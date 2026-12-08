// Date helpers. Dates are stored as ISO "YYYY-MM-DD" strings (local calendar dates);
// timestamps are stored as full ISO strings.

const pad = (n) => String(n).padStart(2, '0');

/** Today's local date as YYYY-MM-DD. */
export function today() {
  return toISODate(new Date());
}

export function toISODate(d) {
  if (!(d instanceof Date) || isNaN(d)) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Parse YYYY-MM-DD as a local date (not UTC). */
export function parseDate(s) {
  if (!s) return null;
  if (s instanceof Date) return s;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s));
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  const d = new Date(s);
  return isNaN(d) ? null : d;
}

export function isValidDate(s) {
  return !!parseDate(s) && /^\d{4}-\d{2}-\d{2}$/.test(String(s));
}

export function addDays(s, n) {
  const d = parseDate(s) || new Date();
  d.setDate(d.getDate() + Number(n || 0));
  return toISODate(d);
}

/** Whole days from a to b (b - a). */
export function daysBetween(a, b) {
  const da = parseDate(a), db = parseDate(b);
  if (!da || !db) return 0;
  return Math.round((db - da) / 86400000);
}

export function nowISO() {
  return new Date().toISOString();
}

export function monthKey(s) {
  return String(s || '').slice(0, 7); // YYYY-MM
}

export function yearOf(s) {
  return String(s || '').slice(0, 4);
}

export function startOfMonth(s = today()) {
  return monthKey(s) + '-01';
}

export function endOfMonth(s = today()) {
  const d = parseDate(startOfMonth(s));
  return toISODate(new Date(d.getFullYear(), d.getMonth() + 1, 0));
}

/** Last N month keys ending with the current month, oldest first. */
export function lastMonths(n, ref = today()) {
  const d = parseDate(ref);
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const x = new Date(d.getFullYear(), d.getMonth() - i, 1);
    out.push(`${x.getFullYear()}-${pad(x.getMonth() + 1)}`);
  }
  return out;
}

/** Inclusive date-range check on YYYY-MM-DD strings (blank bounds are open). */
export function inRange(s, from, to) {
  if (!s) return false;
  const d = String(s).slice(0, 10);
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}

/** Timestamp string usable in filenames: YYYY-MM-DD_HH-mm-ss */
export function fileStamp(d = new Date(), sep = '-') {
  return `${toISODate(d)}_${pad(d.getHours())}${sep}${pad(d.getMinutes())}${sep}${pad(d.getSeconds())}`;
}
