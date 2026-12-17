import { quoteIdentifier } from './sqlBuilder.js';

function labelLiteral(label, dialect) {
  // Chart labels are strings. Preserve the existing numeric filter behavior.
  const text = String(label);
  if (/^-?\d+(\.\d+)?$/.test(text.trim())) return text.trim();

  if (dialect === 'mysql') {
    // UTF-8 text literal with no SQL metacharacters from the label. Works
    // regardless of NO_BACKSLASH_ESCAPES and retains text collation rules.
    const bytes = new TextEncoder().encode(text);
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return `_utf8mb4 X'${hex}'`;
  }

  const quoted = text.replace(/'/g, "''");
  // E strings give backslashes consistent semantics in both PostgreSQL modes.
  if (dialect === 'postgres') return `E'${quoted.replace(/\\/g, '\\\\')}'`;
  return `'${quoted}'`;
}

export function buildDrilldownSql(baseSql, column, label, dialect) {
  const base = String(baseSql || '').replace(/;\s*$/, '').trim();
  if (!base || !['mysql', 'postgres', 'sqlite'].includes(dialect)) return null;
  return `SELECT *\nFROM (\n${base.split('\n').map(line => '  ' + line).join('\n')}\n) AS drilldown_source\nWHERE ${quoteIdentifier(dialect, column)} = ${labelLiteral(label, dialect)}\nLIMIT 200;`;
}
