const MAX_EXPRESSION_LENGTH = 256;
const MAX_TOKENS = 64;
const MAX_NESTING = 12;

function tokenize(source) {
  const tokens = [];
  let index = 0;
  while (index < source.length) {
    const rest = source.slice(index);
    if (/^\s/.test(rest)) {
      index += 1;
      continue;
    }

    const number = /^(?:\d+(?:\.\d*)?|\.\d+)/.exec(rest);
    if (number) {
      tokens.push({ type: 'number', value: number[0] });
      index += number[0].length;
    } else {
      const identifier = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
      if (identifier) {
        tokens.push({ type: 'reference', value: identifier[0] });
        index += identifier[0].length;
      } else if ('+-*/()'.includes(source[index])) {
        tokens.push({ type: source[index], value: source[index] });
        index += 1;
      } else {
        throw new Error('Use aggregate references, numbers, +, -, *, /, and parentheses only.');
      }
    }

    if (tokens.length > MAX_TOKENS) throw new Error(`Use no more than ${MAX_TOKENS} formula tokens.`);
  }
  return tokens;
}

/** Parse a deliberately small arithmetic grammar. Formula text is never emitted as SQL. */
export function parseMetricExpression(source, allowedReferences = []) {
  if (typeof source !== 'string' || source.trim() === '') throw new Error('Enter a formula.');
  if (source.length > MAX_EXPRESSION_LENGTH) {
    throw new Error(`Formula must be ${MAX_EXPRESSION_LENGTH} characters or fewer.`);
  }

  const tokens = tokenize(source);
  const allowed = new Set(allowedReferences);
  let position = 0;
  const peek = () => tokens[position];
  const consume = type => {
    const token = tokens[position];
    if (!token || token.type !== type) throw new Error(`Expected ${type === ')' ? 'a closing parenthesis' : 'an expression'}.`);
    position += 1;
    return token;
  };

  function parsePrimary(depth) {
    const token = peek();
    if (!token) throw new Error('Complete the formula.');
    if (token.type === 'number') {
      position += 1;
      return { type: 'number', value: token.value };
    }
    if (token.type === 'reference') {
      position += 1;
      if (!allowed.has(token.value)) throw new Error(`Unknown aggregate reference: ${token.value}.`);
      return { type: 'reference', name: token.value };
    }
    if (token.type === '+' || token.type === '-') {
      position += 1;
      return { type: 'unary', operator: token.type, value: parsePrimary(depth) };
    }
    if (token.type === '(') {
      if (depth >= MAX_NESTING) throw new Error(`Use no more than ${MAX_NESTING} nested parentheses.`);
      position += 1;
      const expression = parseExpression(depth + 1);
      consume(')');
      return expression;
    }
    throw new Error('Expected a number, aggregate reference, or parenthesized expression.');
  }

  function parseTerm(depth) {
    let node = parsePrimary(depth);
    while (peek()?.type === '*' || peek()?.type === '/') {
      const operator = tokens[position++].type;
      node = { type: 'binary', operator, left: node, right: parsePrimary(depth) };
    }
    return node;
  }

  function parseExpression(depth = 0) {
    let node = parseTerm(depth);
    while (peek()?.type === '+' || peek()?.type === '-') {
      const operator = tokens[position++].type;
      node = { type: 'binary', operator, left: node, right: parseTerm(depth) };
    }
    return node;
  }

  const expression = parseExpression();
  if (position !== tokens.length) throw new Error('Unexpected text after the formula.');
  return expression;
}

export function collectMetricReferences(node, references = new Set()) {
  if (node.type === 'reference') references.add(node.name);
  if (node.type === 'unary') collectMetricReferences(node.value, references);
  if (node.type === 'binary') {
    collectMetricReferences(node.left, references);
    collectMetricReferences(node.right, references);
  }
  return references;
}

export function compileMetricExpression(node, aggregateExpressions, connectionType = 'postgres') {
  const aggregateSql = aggregateExpressions instanceof Map
    ? aggregateExpressions
    : new Map(Object.entries(aggregateExpressions || {}));

  if (node.type === 'number') return node.value;
  if (node.type === 'reference') {
    const expression = aggregateSql.get(node.name);
    if (!expression) throw new Error(`Unknown aggregate reference: ${node.name}.`);
    return expression;
  }
  if (node.type === 'unary') return `(${node.operator}${compileMetricExpression(node.value, aggregateSql, connectionType)})`;
  if (node.type === 'binary') {
    const left = compileMetricExpression(node.left, aggregateSql, connectionType);
    const right = compileMetricExpression(node.right, aggregateSql, connectionType);
    if (node.operator === '/') {
      const numerator = connectionType === 'sqlite'
        ? `CAST(${left} AS REAL)`
        : connectionType === 'postgres'
          ? `CAST(${left} AS NUMERIC)`
          : left;
      return `(CASE WHEN (${right}) = 0 THEN NULL ELSE (${numerator}) / (${right}) END)`;
    }
    return `((${left}) ${node.operator} (${right}))`;
  }
  throw new Error('Invalid formula expression.');
}
