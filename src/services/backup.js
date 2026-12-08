// Full JSON backup, validation and restore (replace or merge).
import * as db from './storage.js';
import { COLLECTIONS, SCHEMA_VERSION, APP_VERSION } from './storage.js';
import { download } from '../utils/dom.js';
import { fileStamp, nowISO, daysBetween, today } from '../utils/date.js';
import { saveSnapshot } from './idb.js';
import { t } from '../i18n/i18n.js';

export const BACKUP_FORMAT = 'tms-backup';

const LABELS = {
  customers: 'Customers', measurementTemplates: 'Measurement Templates', measurements: 'Measurements',
  clothingTypes: 'Clothing Types', orders: 'Orders', invoices: 'Invoices', payments: 'Payments', expenses: 'Expenses',
};
/** Display label for a collection (already translated). */
export const collectionLabel = (c) => (LABELS[c] ? t(LABELS[c]) : c);

export function backupFilename(d = new Date(), sep = '-') {
  return `TMS_Backup_${fileStamp(d, sep)}.json`;
}

/** Build the backup object: schema/app version, timestamp, counts and full data. */
export function buildBackup() {
  const data = db.exportData();
  const counts = Object.fromEntries(COLLECTIONS.map((c) => [c, data[c].length]));
  return { format: BACKUP_FORMAT, app: 'Tailor Management System', schemaVersion: SCHEMA_VERSION, appVersion: APP_VERSION, backupAt: nowISO(), counts, data };
}

export function backupJSON() {
  return JSON.stringify(buildBackup(), null, 1);
}

/** Download a full JSON backup and record the backup time. */
export function downloadBackup() {
  const json = backupJSON();
  download(new Blob([json], { type: 'application/json' }), backupFilename());
  db.updateMeta({ lastBackupAt: nowISO(), lastBackupMethod: 'download' });
  return { size: json.length };
}

// ---------------- Validation ----------------

const REQUIRED = {
  customers: ['name'],
  measurementTemplates: ['name', 'fields'],
  measurements: ['customerId', 'values'],
  clothingTypes: ['name'],
  orders: ['number', 'customerId', 'items'],
  invoices: ['number', 'customerId', 'items'],
  payments: ['number', 'invoiceId', 'amount'],
  expenses: ['date', 'amount'],
};
const NUMBERED = { orders: 'number', invoices: 'number', payments: 'number', customers: 'code' };

/**
 * Validate a parsed backup file. Returns { ok, errors, warnings, info, data }.
 * Errors block the restore; warnings are shown but allowed.
 */
export function validateBackup(obj) {
  const errors = [], warnings = [];
  if (!obj || typeof obj !== 'object') return { ok: false, errors: [t('The file is not a valid JSON backup.')], warnings };
  // Accept both the wrapped backup format and a raw database export.
  const data = obj.format === BACKUP_FORMAT || obj.data ? obj.data : (obj.customers && obj.meta ? obj : null);
  if (!data || typeof data !== 'object') return { ok: false, errors: [t('This file does not look like a Tailor Management System backup (no data section found).')], warnings };
  const schemaVersion = Number(obj.schemaVersion ?? data.meta?.schemaVersion ?? 1);
  if (schemaVersion > SCHEMA_VERSION) errors.push(t('This backup was made by a newer version of the app (schema {version}). Please update the app first.', { version: schemaVersion }));

  for (const c of COLLECTIONS) {
    if (data[c] === undefined) { warnings.push(t('{section}: section missing — treated as empty.', { section: collectionLabel(c) })); continue; }
    if (!Array.isArray(data[c])) { errors.push(t('{section}: expected a list of records.', { section: collectionLabel(c) })); continue; }
    const ids = new Set(), nums = new Set();
    data[c].forEach((r, i) => {
      if (!r || typeof r !== 'object') { errors.push(t('{section} #{n}: invalid record.', { section: collectionLabel(c), n: i + 1 })); return; }
      if (!r.id || typeof r.id !== 'string') errors.push(t('{section} #{n}: missing ID.', { section: collectionLabel(c), n: i + 1 }));
      else if (ids.has(r.id)) errors.push(t('{section}: duplicate ID {id}.', { section: collectionLabel(c), id: r.id }));
      else ids.add(r.id);
      for (const f of REQUIRED[c] || []) {
        if (r[f] === undefined || r[f] === null || r[f] === '') errors.push(t('{section} #{n}: missing required field "{field}".', { section: collectionLabel(c), n: i + 1, field: f }));
      }
      const nf = NUMBERED[c];
      if (nf && r[nf]) { if (nums.has(r[nf])) errors.push(t('{section}: duplicate number {number}.', { section: collectionLabel(c), number: r[nf] })); nums.add(r[nf]); }
    });
  }
  if (errors.length > 30) errors.splice(30, errors.length - 30, t('…and more errors.'));

  // Referential integrity (warnings): broken links are reported, not silently dropped.
  if (!errors.length) {
    const orderIds = new Set((data.orders || []).map((r) => r.id));
    const has = (c, id) => orderIds.has(id);
    const custIds = new Set((data.customers || []).map((r) => r.id));
    const invIds = new Set((data.invoices || []).map((r) => r.id));
    const brokenOrders = (data.orders || []).filter((o) => !custIds.has(o.customerId)).length;
    const brokenPays = (data.payments || []).filter((p) => !invIds.has(p.invoiceId)).length;
    const brokenMeas = (data.measurements || []).filter((m) => !custIds.has(m.customerId)).length;
    const brokenInv = (data.invoices || []).filter((i) => !custIds.has(i.customerId) || (i.orderId && !has('orders', i.orderId))).length;
    if (brokenOrders) warnings.push(t('{n} order(s) reference customers that are not in the backup.', { n: brokenOrders }));
    if (brokenInv) warnings.push(t('{n} invoice(s) reference missing customers or orders.', { n: brokenInv }));
    if (brokenPays) warnings.push(t('{n} payment(s) reference invoices that are not in the backup.', { n: brokenPays }));
    if (brokenMeas) warnings.push(t('{n} measurement(s) reference missing customers.', { n: brokenMeas }));
  }

  const counts = Object.fromEntries(COLLECTIONS.map((c) => [c, Array.isArray(data[c]) ? data[c].length : 0]));
  return {
    ok: errors.length === 0, errors, warnings, data,
    info: { backupAt: obj.backupAt || data.meta?.lastModifiedAt || null, appVersion: obj.appVersion || data.meta?.appVersion || t('unknown'), schemaVersion, counts, businessName: data.settings?.business?.name || '' },
  };
}

// ---------------- Restore ----------------

/** Save a safety copy of current data to IndexedDB (and optionally download it). */
export async function safetySnapshot(reason, { downloadCopy = true } = {}) {
  const json = backupJSON();
  let saved = false;
  try { await saveSnapshot(json, reason); saved = true; } catch (e) { console.warn('Snapshot failed', e); }
  if (downloadCopy) download(new Blob([json], { type: 'application/json' }), `TMS_PreRestore_${fileStamp()}.json`);
  if (!saved && !downloadCopy) throw new Error(t('Could not save a safety copy of the current data. Restore cancelled.'));
  return saved;
}

/** Replace all data with the backup. Device-only settings (PIN, Telegram key) are kept. */
export async function restoreReplace(data, opts = {}) {
  await safetySnapshot('Before replace restore', opts);
  const next = structuredClone(data);
  for (const c of COLLECTIONS) if (!Array.isArray(next[c])) next[c] = [];
  next.meta = { ...(next.meta || {}), lastRestoreAt: nowISO() };
  db.importData(next);
}

const stableStr = (r) => { const { updatedAt, ...rest } = r; return JSON.stringify(rest, Object.keys(rest).sort()); };

/** Analyse what a merge would do, per collection. */
export function planMerge(data) {
  const state = db._state();
  const plan = {};
  for (const c of COLLECTIONS) {
    const incoming = Array.isArray(data[c]) ? data[c] : [];
    const p = { add: [], identical: 0, conflicts: [], newerCount: 0 };
    for (const r of incoming) {
      const ex = db.getById(c, r.id);
      if (!ex) p.add.push(r);
      else if (stableStr(ex) === stableStr(r)) p.identical++;
      else {
        const newer = (r.updatedAt || '') > (ex.updatedAt || '');
        if (newer) p.newerCount++;
        p.conflicts.push({ incoming: r, existing: ex, newer });
      }
    }
    const nf = NUMBERED[c];
    if (nf) {
      const existingNums = new Map(state[c].map((r) => [r[nf], r.id]));
      p.numberClashes = p.add.filter((r) => r[nf] && existingNums.has(r[nf]) && existingNums.get(r[nf]) !== r.id).length;
    }
    plan[c] = p;
  }
  return plan;
}

/** Give a record a new unique number when it clashes during a merge. */
function renumber(number, taken) {
  const m = /^(.*?)(\d+)$/.exec(number);
  if (!m) { let i = 2; while (taken.has(`${number}-${i}`)) i++; return `${number}-${i}`; }
  const base = m[1], width = m[2].length;
  let max = 0;
  for (const n of taken) if (n && n.startsWith(base)) { const s = Number(n.slice(base.length)); if (Number.isFinite(s)) max = Math.max(max, s); }
  return base + String(max + 1).padStart(width, '0');
}

/**
 * Merge records by ID. strategy for conflicting IDs:
 *  'keep'      – keep the existing record (default, never overwrites)
 *  'newer'     – take the backup record only when its updatedAt is newer
 *  'overwrite' – take the backup record
 * Settings are not changed by a merge. Returns a summary.
 */
export async function restoreMerge(data, strategy = 'keep', opts = {}) {
  await safetySnapshot('Before merge restore', opts);
  const next = db.exportData();
  const live = db._state();
  next.settings = structuredClone(live.settings);
  const summary = { added: 0, updated: 0, skipped: 0, renumbered: [] };
  for (const c of COLLECTIONS) {
    const incoming = Array.isArray(data[c]) ? data[c] : [];
    const byId = new Map(next[c].map((r, i) => [r.id, i]));
    const nf = NUMBERED[c];
    const taken = nf ? new Set(next[c].map((r) => r[nf])) : null;
    for (const r of incoming) {
      const i = byId.get(r.id);
      if (i === undefined) {
        const rec = structuredClone(r);
        if (nf && rec[nf] && taken.has(rec[nf])) {
          const old = rec[nf];
          rec[nf] = renumber(old, taken);
          summary.renumbered.push(`${old} → ${rec[nf]}`);
        }
        if (nf) taken.add(rec[nf]);
        next[c].push(rec);
        byId.set(rec.id, next[c].length - 1);
        summary.added++;
      } else {
        const ex = next[c][i];
        if (stableStr(ex) === stableStr(r)) { summary.skipped++; continue; }
        const take = strategy === 'overwrite' || (strategy === 'newer' && (r.updatedAt || '') > (ex.updatedAt || ''));
        if (take) {
          const rec = structuredClone(r);
          if (nf && rec[nf] !== ex[nf] && taken.has(rec[nf])) rec[nf] = ex[nf];
          next[c][i] = rec;
          summary.updated++;
        } else summary.skipped++;
      }
    }
  }
  // Keep the higher counter values so new numbers continue after merged records.
  const inCounters = data.meta?.counters || {};
  for (const [k, v] of Object.entries(inCounters)) next.meta.counters[k] = Math.max(next.meta.counters[k] || 0, Number(v) || 0);
  next.meta.lastRestoreAt = nowISO();
  db.importData(next);
  return summary;
}

// ---------------- Reminders ----------------

const INTERVAL = { daily: 1, weekly: 7, monthly: 30, manual: null };

export function backupStatus() {
  const meta = db.getMeta();
  const s = db.getSettings().backup;
  const last = meta.lastBackupAt;
  const days = last ? daysBetween(last.slice(0, 10), today()) : null;
  const hasData = COLLECTIONS.some((c) => !['measurementTemplates', 'clothingTypes'].includes(c) && db.getAll(c).length > 0);
  const interval = INTERVAL[s.reminder] ?? null;
  const due = !!interval && hasData && (days === null || days >= interval);
  const warn = hasData && (days === null || days >= (Number(s.warnDays) || 7));
  let level = 'ok';
  if (warn) level = 'danger';
  else if (due) level = 'warning';
  else if (!last) level = hasData ? 'warning' : 'none';
  return { last, days, due, warn, level, hasData, reminder: s.reminder, warnDays: s.warnDays };
}
