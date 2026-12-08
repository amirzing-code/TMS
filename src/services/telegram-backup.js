// Optional Telegram cloud backup via a Cloudflare Worker.
// The Telegram bot token NEVER reaches the browser: it lives only in the Worker's secrets.
// The browser holds just the Worker URL and a separate backup API key that the Worker checks.
import * as db from './storage.js';
import { backupJSON, backupFilename } from './backup.js';
import { nowISO } from '../utils/date.js';
import { t } from '../i18n/i18n.js';

const COMPRESS_OVER = 4 * 1024 * 1024; // gzip backups larger than ~4 MB

function cfg(override = {}) {
  const tg = { ...db.getSettings().telegram, ...override };
  const endpoint = String(tg.endpoint || '').trim().replace(/\/+$/, '');
  if (!endpoint) throw new Error(t('Enter your Cloudflare Worker endpoint URL first.'));
  if (!/^https:\/\//i.test(endpoint) && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(endpoint)) throw new Error(t('The endpoint must use https://'));
  if (!tg.apiKey) throw new Error(t('Enter the backup API key first.'));
  return { endpoint, apiKey: tg.apiKey };
}

async function call(url, opts, timeoutMs = 30000) {
  if (!navigator.onLine) throw new Error(t('You are offline. Telegram backup needs an internet connection.'));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(url, { ...opts, signal: ctrl.signal, mode: 'cors', cache: 'no-store' });
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? t('The request timed out.') : t('Could not reach the backup endpoint. Check the URL and your connection.'));
  } finally { clearTimeout(timer); }
  let body = {};
  try { body = await res.json(); } catch { /* non-JSON */ }
  if (!res.ok || body.ok === false) {
    // The Worker's own error text is shown as received; only our fallback messages are translated.
    const fallback = { 401: 'The API key was rejected.', 413: 'The backup is too large for the endpoint.', 429: 'Too many requests. Please wait a minute and try again.' }[res.status];
    const msg = body.error || (fallback && t(fallback)) || t('Endpoint returned an error ({status}).', { status: res.status });
    throw new Error(msg);
  }
  return body;
}

/** Check that the Worker is reachable, the API key is valid and the bot can reach Telegram. */
export async function testConnection(override) {
  const { endpoint, apiKey } = cfg(override);
  const body = await call(`${endpoint}/health`, { method: 'GET', headers: { 'X-API-Key': apiKey } }, 15000);
  db.updateMeta({ telegram: { lastTestAt: nowISO(), connected: true, bot: body.bot || '' } });
  return body;
}

async function gzip(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).blob();
}

/** Export the database and send it to Telegram via the Worker. */
export async function sendBackup() {
  const { endpoint, apiKey } = cfg();
  const json = backupJSON();
  let file = new Blob([json], { type: 'application/json' });
  let filename = backupFilename(new Date(), '');
  if (json.length > COMPRESS_OVER && 'CompressionStream' in window) {
    file = await gzip(json);
    filename += '.gz';
  }
  const form = new FormData();
  form.append('file', file, filename);
  form.append('meta', JSON.stringify({
    business: db.getSettings().business.name,
    createdAt: nowISO(),
    records: { customers: db.getAll('customers').length, orders: db.getAll('orders').length, invoices: db.getAll('invoices').length, payments: db.getAll('payments').length },
  }));
  db.updateMeta({ telegram: { lastAttemptAt: nowISO() } });
  try {
    const body = await call(`${endpoint}/backup`, { method: 'POST', headers: { 'X-API-Key': apiKey }, body: form }, 90000);
    const at = nowISO();
    db.updateMeta({ lastBackupAt: at, lastBackupMethod: 'telegram', telegram: { lastSuccessAt: at, lastResult: 'success', lastSize: file.size, lastError: '', connected: true } });
    return { ...body, size: file.size, filename };
  } catch (e) {
    db.updateMeta({ telegram: { lastResult: 'failed', lastError: e.message } });
    throw e;
  }
}
