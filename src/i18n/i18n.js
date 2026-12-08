// Interface language (English / Bahasa Melayu).
//
// Usage:  t('Save')                          -> 'Simpan' when Malay is active
//         t('Delete {name}?', { name: esc(c.name) })
//         td(value)  — for built-in default *data* (seed categories, template field labels,
//                      default invoice texts). Returns the Malay version only when the stored
//                      value is still the untouched English default, so user-typed text is
//                      never altered.
//
// The English text itself is the key, so a missing translation simply shows English.
// Never call t() at module top level: the language is chosen at startup, after imports.
// Values inserted with {vars} are NOT escaped — escape user data before passing it.
import ms from './ms/index.js';

const DICTS = { ms };
let lang = 'en';
const missing = new Set();

export const LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'ms', label: 'Bahasa Melayu' },
];

export function setLang(l) {
  lang = l === 'ms' ? 'ms' : 'en';
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
}

export const getLang = () => lang;

/** BCP-47 locale for Intl / toLocaleString. */
export const locale = () => (lang === 'ms' ? 'ms-MY' : 'en-MY');

/** Language to use on first run when the user has not chosen one. */
export function detectLang() {
  const n = (typeof navigator !== 'undefined' && (navigator.languages?.[0] || navigator.language)) || '';
  return /^(ms|id)\b/i.test(n) ? 'ms' : 'en';
}

function fill(s, vars) {
  return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s;
}

export function t(text, vars) {
  if (text == null) return '';
  let s = text;
  if (lang !== 'en') {
    const hit = DICTS[lang][text];
    if (hit != null) s = hit;
    else missing.add(text);
  }
  return fill(s, vars);
}

/** Translate built-in default data only (no missing-key tracking). */
export function td(value) {
  if (value == null || lang === 'en') return value ?? '';
  return DICTS[lang][value] ?? value;
}

/** Strings requested but not found in the active dictionary (for development/tests). */
export const missingTranslations = () => [...missing].sort();
