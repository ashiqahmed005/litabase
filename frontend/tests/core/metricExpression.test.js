import { describe, expect, it } from 'vitest';
import {
  collectMetricReferences,
  compileMetricExpression,
  parseMetricExpression,
} from '../../js/core/metricExpression.js';

const references = new Set(['agg_1', 'agg_2']);

describe('parseMetricExpression()', () => {
  it('respects standard operator precedence and parentheses', () => {
    const expression = parseMetricExpression('agg_1 - agg_2 / (2 + 1)', references);
    expect(expression).toEqual({
      type: 'binary', operator: '-',
      left: { type: 'reference', name: 'agg_1' },
      right: {
        type: 'binary', operator: '/',
        left: { type: 'reference', name: 'agg_2' },
        right: {
          type: 'binary', operator: '+',
          left: { type: 'number', value: '2' },
          right: { type: 'number', value: '1' },
        },
      },
    });
  });

  it('accepts unary signs and reports the referenced aggregates', () => {
    const expression = parseMetricExpression('-agg_1 + +.5', references);
    expect(collectMetricReferences(expression)).toEqual(new Set(['agg_1']));
  });

  it.each([
    ['agg_3 + 1', 'Unknown aggregate reference: agg_3.'],
    ['SUM(agg_1)', 'Unknown aggregate reference: SUM.'],
    ['agg_1; DROP TABLE users', 'Use aggregate references, numbers, +, -, *, /, and parentheses only.'],
    ['agg_1 +', 'Complete the formula.'],
    ['(agg_1 + agg_2', 'Expected a closing parenthesis.'],
    ['', 'Enter a formula.'],
  ])('rejects invalid formula %j', (source, message) => {
    expect(() => parseMetricExpression(source, references)).toThrow(message);
  });

  it('bounds formula length, token count, and nesting', () => {
    expect(() => parseMetricExpression('1'.repeat(257), references)).toThrow('256 characters or fewer');
    expect(() => parseMetricExpression(Array(34).fill('a').join('+'), ['a'])).toThrow('formula tokens');
    expect(() => parseMetricExpression(`${'('.repeat(13)}agg_1${')'.repeat(13)}`, references)).toThrow('nested parentheses');
  });
});

describe('compileMetricExpression()', () => {
  it('expands only mapped aggregate SQL and returns NULL for division by zero', () => {
    const ast = parseMetricExpression('(agg_1 - agg_2) / agg_1', references);
    const sql = compileMetricExpression(ast, new Map([
      ['agg_1', 'SUM("revenue")'],
      ['agg_2', 'SUM("cost")'],
    ]), 'postgres');
    expect(sql).toBe('(CASE WHEN (SUM("revenue")) = 0 THEN NULL ELSE (CAST(((SUM("revenue")) - (SUM("cost"))) AS NUMERIC)) / (SUM("revenue")) END)');
  });

  it('avoids integer truncation in PostgreSQL and SQLite division', () => {
    const ast = parseMetricExpression('agg_1 / agg_2', references);
    const aggregateSql = new Map([['agg_1', 'COUNT(*)'], ['agg_2', 'COUNT(*)']]);
    expect(compileMetricExpression(ast, aggregateSql, 'postgres')).toContain('CAST(COUNT(*) AS NUMERIC)');
    expect(compileMetricExpression(ast, aggregateSql, 'sqlite')).toContain('CAST(COUNT(*) AS REAL)');
    expect(compileMetricExpression(ast, aggregateSql, 'mysql')).not.toContain('CAST(');
    expect(compileMetricExpression(ast, aggregateSql, 'clickhouse')).not.toContain('CAST(');
    expect(compileMetricExpression(ast, aggregateSql, 'duckdb')).not.toContain('CAST(');
  });

  it('rejects AST references without an SQL mapping', () => {
    expect(() => compileMetricExpression(
      parseMetricExpression('agg_1', references),
      new Map(),
    )).toThrow('Unknown aggregate reference: agg_1.');
  });
});
