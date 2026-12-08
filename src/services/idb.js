// Tiny IndexedDB wrapper used for safety snapshots taken before a restore.
// (IndexedDB has far more room than LocalStorage, so a full copy fits even when LocalStorage is nearly full.)
import { t } from '../i18n/i18n.js';

const DB_NAME = 'tms-aux';
const STORE = 'snapshots';
const MAX_SNAPSHOTS = 5;

function open() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error(t('IndexedDB is not available in this browser.')));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(mode, fn) {
  return open().then((dbh) => new Promise((resolve, reject) => {
    const trx = dbh.transaction(STORE, mode);
    const store = trx.objectStore(STORE);
    const out = fn(store);
    trx.oncomplete = () => { dbh.close(); resolve(out?.result ?? out); };
    trx.onerror = () => { dbh.close(); reject(trx.error); };
  }));
}

export async function saveSnapshot(json, reason) {
  const rec = { id: `snap-${Date.now()}`, createdAt: new Date().toISOString(), reason, size: json.length, json };
  await tx('readwrite', (s) => s.put(rec));
  const all = await listSnapshots();
  for (const old of all.slice(MAX_SNAPSHOTS)) await deleteSnapshot(old.id);
  return rec;
}

export async function listSnapshots() {
  const all = await tx('readonly', (s) => s.getAll());
  return (all || []).map(({ json, ...meta }) => meta).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getSnapshot(id) {
  return tx('readonly', (s) => s.get(id));
}

export async function deleteSnapshot(id) {
  return tx('readwrite', (s) => s.delete(id));
}
