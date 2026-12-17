import { quoteIdentifier } from './sqlBuilder.js';

function labelLiteral(label, dialect) {
  if (label == null) return 'NULL';
  const text = String(label);
  if (/^-?\d+(\.\d+)?$/.test(text.trim())) return text.trim();

  if (dialect === 'mysql') {
    // A UTF-8 hex literal preserves the text in either MySQL backslash mode.
    const hex = Array.from(new TextEncoder().encode(text), byte => byte.toString(16).padStart(2, '0')).join('');
    return `_utf8mb4 X'${hex}'`;
  }
  return `'${text.replace(/'/g, "''")}'`;
}

export function buildDrilldownSql(baseSql, column, label, dialect) {
  const base = String(baseSql || '').replace(/;\s*$/, '').trim();
  if (!base || !['mysql', 'postgres', 'sqlite'].includes(dialect)) return null;

  const quotedCol = quoteIdentifier(dialect, column);
  return `SELECT *\nFROM (\n${base.split('\n').map(line => '  ' + line).join('\n')}\n) AS drilldown_source\nWHERE ${quotedCol} = ${labelLiteral(label, dialect)}\nLIMIT 200;`;
}
