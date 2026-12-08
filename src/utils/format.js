import { parseDate } from './date.js';

// Formatting preferences are pushed in by the storage service whenever settings change,
// so this module stays free of storage dependencies.
const prefs = {
  currencySymbol: 'RM',
  currencyCode: 'MYR',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
};

export function setFormatPrefs(p = {}) {
  Object.assign(prefs, p);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');

/** Round to 2 decimal places using integer cents to avoid float drift. */
export function round2(n) {
  return Math.round((Number(n) || 0) * 100 + Number.EPSILON) / 100;
}

/** "RM 1,250.00" (Malaysian Ringgit formatting by default). */
export function money(n, { symbol = true } = {}) {
  const v = round2(n);
  const neg = v < 0;
  const s = Math.abs(v).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${neg ? '-' : ''}${symbol ? prefs.currencySymbol + ' ' : ''}${s}`;
}

export function currencySymbol() {
  return prefs.currencySymbol;
}

export function number(n, dp = 0) {
  return (Number(n) || 0).toLocaleString('en-MY', { minimumFractionDigits: dp, maximumFractionDigits: dp });
}

/** Format a YYYY-MM-DD (or ISO) date according to the date-format preference. */
export function fmtDate(s) {
  const d = parseDate(s);
  if (!d) return '—';
  const dd = pad(d.getDate()), mm = pad(d.getMonth() + 1), yyyy = d.getFullYear();
  switch (prefs.dateFormat) {
    case 'YYYY-MM-DD': return `${yyyy}-${mm}-${dd}`;
    case 'DD MMM YYYY': return `${dd} ${MONTHS[d.getMonth()]} ${yyyy}`;
    case 'MM/DD/YYYY': return `${mm}/${dd}/${yyyy}`;
    default: return `${dd}/${mm}/${yyyy}`;
  }
}

export function fmtTime(iso) {
  const d = iso instanceof Date ? iso : new Date(iso);
  if (isNaN(d)) return '';
  if (prefs.timeFormat === '24h') return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const h = d.getHours() % 12 || 12;
  return `${h}:${pad(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
}

export function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d)) return '—';
  return `${fmtDate(iso)}, ${fmtTime(d)}`;
}

export function fmtMonth(key) {
  const [y, m] = String(key).split('-');
  return `${MONTHS[(+m || 1) - 1]} ${y}`;
}

export function fmtBytes(b) {
  if (!b) return '0 B';
  if (b < 1024) return `${b} B`;
  if (b < 1048576) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1048576).toFixed(2)} MB`;
}

/** Escape text for safe HTML interpolation. */
export function esc(v) {
  if (v === null || v === undefined) return '';
  return String(v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function initials(name = '') {
  return name.trim().split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase() || '?';
}

/** Digits-only phone suitable for wa.me (Malaysian local numbers get the 60 country code). */
export function waNumber(phone = '') {
  let d = String(phone).replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('0')) d = '6' + d; // 012... -> 6012...
  return d;
}

export function waLink(phone, text = '') {
  const n = waNumber(phone);
  if (!n) return '';
  return `https://wa.me/${n}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

export function plural(n, word, pl = word + 's') {
  return `${n} ${n === 1 ? word : pl}`;
}
