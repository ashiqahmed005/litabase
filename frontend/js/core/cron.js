// ===== Cron helpers =====
// Lightweight, dependency-free descriptions and next-run estimation for the
// standard five-field cron syntax accepted by the server (node-cron).
// The server stays authoritative; these helpers are for labels and form hints.

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DOW_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DOW_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function _parseValue(token, min, max, names = null) {
  const lower = token.toLowerCase();
  if (names && names.includes(lower)) return names.indexOf(lower) + (min === 1 ? 1 : 0);
  if (!/^\d+$/.test(token)) return null;
  const value = Number(token);
  return value >= min && value <= max ? value : null;
}

function _parseField(field, min, max, names = null) {
  const values = new Set();
  for (const part of field.split(',')) {
    if (!part) return null;
    const [rangePart, stepPart] = part.split('/');
    if (stepPart !== undefined && !/^\d+$/.test(stepPart)) return null;
    const step = stepPart === undefined ? 1 : Number(stepPart);
    if (!Number.isInteger(step) || step < 1) return null;
    let start;
    let end;
    if (rangePart === '*') {
      start = min;
      end = max;
    } else if (rangePart.includes('-')) {
      const [from, to] = rangePart.split('-');
      start = _parseValue(from, min, max, names);
      end = _parseValue(to, min, max, names);
      if (start === null || end === null || start > end) return null;
    } else {
      start = _parseValue(rangePart, min, max, names);
      if (start === null) return null;
      end = stepPart === undefined ? start : max;
    }
    for (let value = start; value <= end; value += step) values.add(value);
  }
  return values;
}

function parseCron(expression) {
  const text = String(expression || '').trim();
  const fields = text.split(/\s+/);
  if (fields.length !== 5) return null;
  const minute = _parseField(fields[0], 0, 59);
  const hour = _parseField(fields[1], 0, 23);
  const dayOfMonth = _parseField(fields[2], 1, 31);
  const month = _parseField(fields[3], 1, 12, MONTH_NAMES);
  const rawDow = _parseField(fields[4], 0, 7, DOW_NAMES);
  if (!minute || !hour || !dayOfMonth || !month || !rawDow) return null;
  const dayOfWeek = new Set([...rawDow].map(value => value === 7 ? 0 : value));
  return {
    expression: text,
    fields,
    minute,
    hour,
    dayOfMonth,
    month,
    dayOfWeek,
  };
}

function _matchesDay(parsed, date) {
  const domRestricted = parsed.fields[2] !== '*';
  const dowRestricted = parsed.fields[4] !== '*';
  const domMatch = parsed.dayOfMonth.has(date.getDate());
  const dowMatch = parsed.dayOfWeek.has(date.getDay());
  if (domRestricted && dowRestricted) return domMatch || dowMatch;
  if (domRestricted) return domMatch;
  if (dowRestricted) return dowMatch;
  return true;
}

export function nextCronRun(expression, from = new Date()) {
  const parsed = parseCron(expression);
  if (!parsed) return null;
  const cursor = new Date(from.getTime());
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);
  // Bound the scan to roughly two years so impossible dates (e.g. Feb 31)
  // resolve quickly instead of looping forever.
  const limit = cursor.getTime() + 2 * 366 * 24 * 60 * 60 * 1000;
  while (cursor.getTime() <= limit) {
    if (!parsed.month.has(cursor.getMonth() + 1)) {
      cursor.setMonth(cursor.getMonth() + 1, 1);
      cursor.setHours(0, 0, 0, 0);
      continue;
    }
    if (!_matchesDay(parsed, cursor)) {
      cursor.setDate(cursor.getDate() + 1);
      cursor.setHours(0, 0, 0, 0);
      continue;
    }
    if (!parsed.hour.has(cursor.getHours())) {
      cursor.setHours(cursor.getHours() + 1, 0, 0, 0);
      continue;
    }
    if (parsed.minute.has(cursor.getMinutes())) return cursor;
    cursor.setMinutes(cursor.getMinutes() + 1);
  }
  return null;
}

function _formatClock(hour, minute) {
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  const suffix = hour < 12 ? 'AM' : 'PM';
  return `${hour12}:${String(minute).padStart(2, '0')} ${suffix}`;
}

function _formatDowList(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length > 1 && sorted.every((value, index) => index === 0 || value === sorted[index - 1] + 1)) {
    return `days ${sorted[0]}–${sorted[sorted.length - 1]}`;
  }
  return sorted.map(value => DOW_LABELS[value]).join(', ');
}

export function describeCron(expression) {
  const parsed = parseCron(expression);
  if (!parsed) return null;
  const [minuteField, hourField, dayField, monthField, dowField] = parsed.fields;
  if (minuteField === '*' && hourField === '*' && dayField === '*' && monthField === '*' && dowField === '*') {
    return 'Every minute';
  }
  const minuteStep = minuteField.match(/^\*\/(\d+)$/);
  if (minuteStep && hourField === '*' && dayField === '*' && monthField === '*' && dowField === '*') {
    const step = Number(minuteStep[1]);
    return step === 1 ? 'Every minute' : `Every ${step} minutes`;
  }
  if (hourField === '*' && dayField === '*' && monthField === '*' && dowField === '*'
    && parsed.minute.size === 1) {
    const minute = [...parsed.minute][0];
    return minute === 0 ? 'Every hour' : `Every hour at minute ${String(minute).padStart(2, '0')}`;
  }
  if (parsed.minute.size === 1 && parsed.hour.size === 1 && monthField === '*') {
    const minute = [...parsed.minute][0];
    const hour = [...parsed.hour][0];
    const clock = _formatClock(hour, minute);
    if (dayField === '*' && dowField === '*') return `Daily at ${clock}`;
    if (dayField === '*' && !parsed.dayOfWeek.has(0) && !parsed.dayOfWeek.has(6)
      && parsed.dayOfWeek.size === 5) {
      return `Weekdays at ${clock}`;
    }
    if (dayField === '*' && parsed.dayOfWeek.size === 2
      && parsed.dayOfWeek.has(0) && parsed.dayOfWeek.has(6)) {
      return `Weekends at ${clock}`;
    }
    if (dayField === '*' && parsed.dayOfWeek.size === 1) {
      return `Weekly on ${_formatDowList(parsed.dayOfWeek)} at ${clock}`;
    }
    if (dowField === '*' && parsed.dayOfMonth.size === 1) {
      return `Monthly on day ${[...parsed.dayOfMonth][0]} at ${clock}`;
    }
    if (dayField !== '*' || dowField !== '*') {
      const parts = [];
      if (dayField !== '*') parts.push(`day ${[...parsed.dayOfMonth].join(', ')}`);
      if (dowField !== '*') parts.push(_formatDowList(parsed.dayOfWeek));
      return `At ${clock} on ${parts.join(' and ')}`;
    }
  }
  return null;
}

export function localTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local time';
  } catch {
    return 'Local time';
  }
}

export function formatCronDateTime(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  try {
    return date.toLocaleString([], {
      weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
      hour: 'numeric', minute: '2-digit',
    });
  } catch {
    return date.toString();
  }
}

export function cronHint(expression, { from = new Date(), timeZone = localTimeZone() } = {}) {
  const description = describeCron(expression);
  if (!description) return { valid: Boolean(parseCron(expression)), description: '', nextRun: null, text: '' };
  const nextRun = nextCronRun(expression, from);
  const nextText = nextRun
    ? `Next run: ${formatCronDateTime(nextRun)} (${timeZone})`
    : 'Next run: none within two years';
  return { valid: true, description, nextRun, text: `${description} · ${nextText}` };
}

export const CRON_PRESETS = [
  { value: '0 9 * * 1', label: 'Weekly · Monday 9:00 AM' },
  { value: '0 9 * * 1-5', label: 'Weekdays · 9:00 AM' },
  { value: '0 8 * * *', label: 'Daily · 8:00 AM' },
  { value: '0 9 1 * *', label: 'Monthly · 1st at 9:00 AM' },
  { value: '0 * * * *', label: 'Hourly' },
];
