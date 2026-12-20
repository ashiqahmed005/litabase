// ===== Utilities =====
// Pure functions with no side effects and no dependencies.
// Safe to call from any layer.
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';

dayjs.extend(relativeTime);

export const Utils = {
  // "Mar 5, 2026"
  formatDate(iso) {
    if (!iso) return '';
    return dayjs(iso).format('MMM D, YYYY');
  },

  // "3 hours ago", "2 days ago"
  fromNow(iso) {
    if (!iso) return '';
    return dayjs(iso).fromNow();
  },

  exportCsv(columns, rows, filename = 'export.csv') {
    const serializeCell = (cell) => {
      if (cell == null) return '';
      const text = String(cell);
      // CSV quoting alone does not stop spreadsheets from interpreting formulas.
      const needsTextPrefix = typeof cell !== 'number'
        && /^(?:[\t\r\n]|\s*[=+@＝＋－＠-])/.test(text);
      const value = needsTextPrefix ? `'${text}` : text;
      return needsTextPrefix || /[,"\r\n]/.test(value)
        ? `"${value.replace(/"/g, '""')}"` : value;
    };
    const csv  = [columns, ...rows].map(row => row.map(serializeCell).join(',')).join('\n');
    const url  = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a    = Object.assign(document.createElement('a'), { href: url, download: filename });
    a.click();
    URL.revokeObjectURL(url);
  },

  // Returns a debounced version of fn that delays invocation until
  // ms milliseconds have elapsed since the last call.
  debounce(fn, ms = 300) {
    let timer;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), ms);
    };
  },
};
