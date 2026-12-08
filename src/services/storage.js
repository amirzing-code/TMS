// Centralised LocalStorage database service.
// All reads/writes of business data go through this module. The whole database lives in
// memory and is written to LocalStorage as one JSON document per committed change.
// If a write fails (e.g. quota exceeded) the in-memory state is rolled back to the last
// successfully saved copy, so nothing is silently lost.

import { uuid, formatNumber } from '../utils/id-generator.js';
import { nowISO, yearOf, today } from '../utils/date.js';
import { assertValid } from '../utils/validation.js';
import { setFormatPrefs } from '../utils/format.js';
import { defaultSettings, defaultTemplates, defaultClothingTypes } from './seed.js';
import { t } from '../i18n/i18n.js';

export const DB_KEY = 'tms.db.v1';
const UI_KEY = 'tms.ui.v1';
export const SCHEMA_VERSION = 1;
export const APP_VERSION = '1.0.0';
export const COLLECTIONS = ['customers', 'measurementTemplates', 'measurements', 'clothingTypes', 'orders', 'invoices', 'payments', 'expenses'];
export const ARCHIVABLE = ['customers', 'clothingTypes', 'measurementTemplates'];

export class StorageFullError extends Error {
  constructor() {
    super(t('Browser storage is full. Your data was not changed. Please download a backup and remove old records or images (such as a large logo).'));
    this.name = 'StorageFullError';
  }
}

let state = null;
let persisted = null;       // last JSON string successfully written
let txDepth = 0;
let dirty = false;
let version = 0;            // bumps on every commit; used for cache invalidation
const listeners = new Set();
const indexCache = new Map(); // collection -> { version, map }

function emptyDB() {
  const templates = defaultTemplates();
  return {
    meta: {
      schemaVersion: SCHEMA_VERSION, appVersion: APP_VERSION,
      createdAt: nowISO(), lastBackupAt: null, lastModifiedAt: null,
      counters: {}, telegram: { lastSuccessAt: null, lastAttemptAt: null, lastResult: null, lastSize: 0, lastError: '' },
    },
    settings: defaultSettings(),
    customers: [],
    measurementTemplates: templates,
    measurements: [],
    clothingTypes: defaultClothingTypes(templates),
    orders: [],
    invoices: [],
    payments: [],
    expenses: [],
  };
}

/** Fill in any keys missing from older/partial data (forward-compatible migration). */
export function normalizeState(s) {
  const base = defaultSettings();
  s.meta = { counters: {}, ...s.meta };
  s.meta.telegram = { lastSuccessAt: null, lastAttemptAt: null, lastResult: null, lastSize: 0, lastError: '', ...(s.meta.telegram || {}) };
  s.meta.schemaVersion = SCHEMA_VERSION;
  s.meta.appVersion = APP_VERSION;
  s.settings = s.settings || {};
  for (const k of Object.keys(base)) {
    if (Array.isArray(base[k])) s.settings[k] = Array.isArray(s.settings[k]) ? s.settings[k] : base[k];
    else s.settings[k] = { ...base[k], ...(s.settings[k] || {}) };
  }
  for (const c of COLLECTIONS) if (!Array.isArray(s[c])) s[c] = [];
  return s;
}

export function init() {
  let raw = null;
  try { raw = localStorage.getItem(DB_KEY); } catch { /* storage blocked */ }
  if (raw) {
    try {
      state = normalizeState(JSON.parse(raw));
      persisted = raw;
    } catch (e) {
      // Corrupt data: keep a copy aside rather than destroying it.
      try { localStorage.setItem(DB_KEY + '.corrupt.' + Date.now(), raw); } catch { /* ignore */ }
      state = emptyDB();
      persisted = null;
    }
  } else {
    state = emptyDB();
  }
  applyPrefs();
  try { commit(); } catch { /* first-run write failed: keep running in memory */ }
  return state;
}

function applyPrefs() {
  const s = state.settings;
  setFormatPrefs({
    currencySymbol: s.currency.symbol || 'RM', currencyCode: s.currency.code || 'MYR',
    dateFormat: s.app.dateFormat, timeFormat: s.app.timeFormat,
  });
}

/** Write state to LocalStorage, rolling back the in-memory state on failure. */
function commit() {
  if (txDepth > 0) { dirty = true; version++; indexCache.clear(); return; }
  state.meta.lastModifiedAt = nowISO();
  const json = JSON.stringify(state);
  try {
    localStorage.setItem(DB_KEY, json);
    persisted = json;
  } catch (err) {
    state = persisted ? JSON.parse(persisted) : emptyDB();
    version++;
    indexCache.clear();
    applyPrefs();
    notify();
    if (err && (err.name === 'QuotaExceededError' || err.code === 22 || err.code === 1014)) throw new StorageFullError();
    throw new Error(t('Could not save data to browser storage. Your last change was not saved.'));
  }
  version++;
  indexCache.clear();
  notify();
}

/** Run several mutations as one atomic write. Throws (and rolls back) if anything fails. */
export function transaction(fn) {
  const snapshot = persisted;
  txDepth++;
  try {
    const result = fn();
    txDepth--;
    if (txDepth === 0 && dirty) { dirty = false; commit(); }
    return result;
  } catch (err) {
    txDepth--;
    if (txDepth === 0) {
      dirty = false;
      state = snapshot ? JSON.parse(snapshot) : emptyDB();
      normalizeState(state);
      indexCache.clear();
      version++;
      applyPrefs();
    }
    throw err;
  }
}

export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function notify() { for (const fn of listeners) { try { fn(version); } catch (e) { console.error(e); } } }
export const getVersion = () => version;

// ---------- Read API (returned objects must be treated as read-only) ----------

export function getAll(collection, { includeArchived = true } = {}) {
  const list = state[collection] || [];
  if (includeArchived || !ARCHIVABLE.includes(collection)) return list;
  return list.filter((r) => r.status !== 'archived');
}

function index(collection) {
  let c = indexCache.get(collection);
  if (!c) {
    c = new Map((state[collection] || []).map((r) => [r.id, r]));
    indexCache.set(collection, c);
  }
  return c;
}

export function getById(collection, id) {
  if (!id) return null;
  return index(collection).get(id) || null;
}

export function find(collection, pred) {
  return getAll(collection).filter(pred);
}

const readApi = { getAll, getById };

// ---------- Write API ----------

export function create(collection, data) {
  const ts = nowISO();
  const rec = { ...structuredClone(data), id: data.id || uuid(), createdAt: data.createdAt || ts, updatedAt: ts };
  assertValid(collection, rec, readApi);
  if (getById(collection, rec.id)) throw new Error(t('A record with this ID already exists.'));
  state[collection].push(rec);
  indexCache.delete(collection);
  commit();
  return getById(collection, rec.id);
}

export function update(collection, id, patch) {
  const list = state[collection];
  const i = list.findIndex((r) => r.id === id);
  if (i < 0) throw new Error(t('Record not found. It may have been deleted.'));
  const rec = { ...list[i], ...structuredClone(patch), id, createdAt: list[i].createdAt, updatedAt: nowISO() };
  assertValid(collection, rec, readApi);
  list[i] = rec;
  indexCache.delete(collection);
  commit();
  return rec;
}

export function remove(collection, id) {
  const list = state[collection];
  const i = list.findIndex((r) => r.id === id);
  if (i < 0) return false;
  list.splice(i, 1);
  indexCache.delete(collection);
  commit();
  return true;
}

export function archive(collection, id) {
  if (!ARCHIVABLE.includes(collection)) throw new Error(t('This record type cannot be archived.'));
  return update(collection, id, { status: 'archived', archivedAt: nowISO() });
}

export function restore(collection, id) {
  if (!ARCHIVABLE.includes(collection)) throw new Error(t('This record type cannot be restored.'));
  return update(collection, id, { status: 'active', archivedAt: null });
}

// ---------- Settings & meta ----------

export const getSettings = () => state.settings;
export const getMeta = () => state.meta;

/** Shallow-merge each settings section, e.g. updateSettings({ business: { name } }). */
export function updateSettings(patch) {
  for (const [k, v] of Object.entries(patch)) {
    if (Array.isArray(v) || typeof v !== 'object' || v === null) state.settings[k] = structuredClone(v);
    else state.settings[k] = { ...state.settings[k], ...structuredClone(v) };
  }
  applyPrefs();
  commit();
  return state.settings;
}

export function updateMeta(patch) {
  for (const [k, v] of Object.entries(patch)) {
    state.meta[k] = (v && typeof v === 'object' && !Array.isArray(v)) ? { ...(state.meta[k] || {}), ...v } : v;
  }
  commit();
}

// ---------- Sequential human-readable numbers ----------

const NUMBER_TYPES = {
  order: { collection: 'orders', prefix: 'orderPrefix' },
  invoice: { collection: 'invoices', prefix: 'invoicePrefix' },
  receipt: { collection: 'payments', prefix: 'receiptPrefix' },
};

/**
 * Issue the next number for a document type (ORD-2026-0001 etc.). The counter is persisted
 * with the record in the same transaction, and existing numbers are checked so duplicates
 * can never be issued (e.g. after merging a backup).
 */
export function nextNumber(type, date = today()) {
  const cfg = NUMBER_TYPES[type];
  const inv = state.settings.invoice;
  const prefix = (inv[cfg.prefix] || type.slice(0, 3).toUpperCase()).trim();
  const fmt = inv.numberFormat || 'year';
  const year = yearOf(date) || yearOf(today());
  const counterKey = `${type}:${prefix}:${fmt === 'plain' ? 'all' : year}`;
  const existing = new Set(state[cfg.collection].map((r) => r.number));
  let seq = state.meta.counters[counterKey] || 0;
  let num;
  do { seq++; num = formatNumber(prefix, seq, year, fmt); } while (existing.has(num));
  state.meta.counters[counterKey] = seq;
  return num;
}

export function nextCustomerCode() {
  const prefix = (state.settings.invoice.customerPrefix || 'CUS').trim();
  const existing = new Set(state.customers.map((c) => c.code));
  let seq = state.meta.counters['customer'] || 0;
  let code;
  do { seq++; code = `${prefix}-${String(seq).padStart(6, '0')}`; } while (existing.has(code));
  state.meta.counters['customer'] = seq;
  return code;
}

// ---------- Whole-database operations (used by backup/restore) ----------

/** Deep copy of the full database. Secrets (Telegram API key, PIN hash) are excluded. */
export function exportData() {
  const copy = structuredClone(state);
  copy.settings.telegram = { ...copy.settings.telegram, apiKey: '' };
  copy.settings.security = { pinEnabled: false, pinHash: '', pinSalt: '', autoLockMinutes: 0 };
  return copy;
}

/** Raw state access for the backup service. */
export const _state = () => state;

/**
 * Replace the entire database (restore). Device-local secrets are preserved.
 * On failure, the previous data is kept.
 */
export function importData(newState) {
  const prev = state;
  const next = normalizeState(structuredClone(newState));
  next.settings.telegram = { ...next.settings.telegram, apiKey: prev.settings.telegram.apiKey };
  next.settings.security = prev.settings.security;
  state = next;
  indexCache.clear();
  try {
    applyPrefs();
    commit();
  } catch (err) {
    state = prev;
    indexCache.clear();
    applyPrefs();
    version++;
    notify();
    throw err;
  }
}

/** Approximate storage usage. Most browsers allow ~5 million characters per origin. */
export function usage() {
  const used = persisted ? persisted.length : 0;
  return { used, quota: 5 * 1024 * 1024, ratio: used / (5 * 1024 * 1024) };
}

// ---------- Small UI-state store (not part of backups) ----------

export const ui = {
  get(key, fallback = null) {
    try { return JSON.parse(localStorage.getItem(UI_KEY) || '{}')[key] ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try {
      const all = JSON.parse(localStorage.getItem(UI_KEY) || '{}');
      all[key] = value;
      localStorage.setItem(UI_KEY, JSON.stringify(all));
    } catch { /* non-critical */ }
  },
};
