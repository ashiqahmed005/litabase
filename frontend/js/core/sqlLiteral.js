/**
 * Format a data value as a SQL literal for SQL that must be copied into an
 * editor. Identifiers must be quoted separately with the dialect's identifier
 * quoting rules.
 */
export function sqlLiteral(value, dialect = 'postgres') {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';

  const text = String(value);
  if (dialect === 'mysql') {
    const bytes = new TextEncoder().encode(text);
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return `CONVERT(X'${hex}' USING utf8mb4)`;
  }
  if (dialect === 'clickhouse') {
    const bytes = new TextEncoder().encode(text);
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return `unhex('${hex}')`;
  }

  if (dialect === 'postgres') {
    let escaped = '';
    for (const character of text) {
      const code = character.charCodeAt(0);
      if (character === '\\') escaped += '\\\\';
      else if (character === "'") escaped += "\\'";
      else if (character === '\b') escaped += '\\b';
      else if (character === '\f') escaped += '\\f';
      else if (character === '\n') escaped += '\\n';
      else if (character === '\r') escaped += '\\r';
      else if (character === '\t') escaped += '\\t';
      else if (code === 0) throw new TypeError('PostgreSQL text values cannot contain NUL');
      else if (code < 0x20 || code === 0x7f) escaped += `\\${code.toString(8).padStart(3, '0')}`;
      else escaped += character;
    }
    return `E'${escaped}'`;
  }

  return `'${text.replace(/'/g, "''")}'`;
}
