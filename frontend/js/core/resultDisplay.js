export function resultCapNotice(truncated) {
  return truncated ? 'Result capped at 5,000 rows' : '';
}
