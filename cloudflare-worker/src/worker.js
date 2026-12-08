/**
 * Tailor Management System — Telegram Backup Worker (Cloudflare Workers, ES module syntax)
 *
 * Receives a JSON backup from the TMS web app and forwards it to a private Telegram chat
 * with the Bot API `sendDocument` method.
 *
 * Secrets (set with `wrangler secret put …`, never committed):
 *   TELEGRAM_BOT_TOKEN  – token from @BotFather
 *   TELEGRAM_CHAT_ID    – your private chat ID (the only chat backups are sent to)
 *   BACKUP_API_KEY      – long random string; the web app sends it in the X-API-Key header
 *
 * Variables (wrangler.toml [vars]):
 *   ALLOWED_ORIGIN      – comma-separated list of origins allowed by CORS, e.g. https://tailor.example.com
 *   MAX_BACKUP_BYTES    – maximum upload size in bytes (default 20 MB; Telegram's bot limit is 50 MB)
 *
 * Optional binding:
 *   RATE_LIMITER        – Cloudflare Rate Limiting binding (see wrangler.toml). Without it, a
 *                         best-effort in-memory limiter per Worker instance is used.
 *
 * Security notes:
 *   - Authentication is the API key check. CORS only controls which web pages may call the
 *     Worker from a browser; it is NOT authentication.
 *   - Secrets are never logged or returned in responses. Backup contents are never logged.
 *   - Only the fixed TELEGRAM_CHAT_ID can receive backups; callers cannot choose a chat.
 */

const DEFAULT_MAX = 20 * 1024 * 1024;
const TELEGRAM_MAX = 50 * 1024 * 1024;
const RATE_LIMIT = 10;          // requests
const RATE_WINDOW_MS = 60_000;  // per minute, per client IP
const memoryBuckets = new Map();

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: cors ? 204 : 403, headers: cors || {} });
    }

    const respond = (status, body) => json(status, body, cors);
    // Browser requests from origins not in ALLOWED_ORIGIN are refused outright.
    if (cors === null) return json(403, { ok: false, error: 'Origin not allowed.' }, null);

    try {
      if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID || !env.BACKUP_API_KEY) {
        return respond(500, { ok: false, error: 'The backup Worker is not fully configured. Set the required secrets with wrangler.' });
      }

      const route = url.pathname.replace(/\/+$/, '') || '/';
      if (!['/health', '/backup'].includes(route)) return respond(404, { ok: false, error: 'Not found.' });

      // Rate limit before doing any work.
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      if (!(await allowRequest(env, ip))) return respond(429, { ok: false, error: 'Too many requests. Please wait a minute and try again.' });

      // Authenticate (constant-time comparison).
      const key = request.headers.get('X-API-Key') || '';
      if (!(await safeEqual(key, env.BACKUP_API_KEY))) return respond(401, { ok: false, error: 'Invalid API key.' });

      if (route === '/health') {
        if (request.method !== 'GET') return respond(405, { ok: false, error: 'Method not allowed.' });
        return respond(200, await health(env));
      }

      if (request.method !== 'POST') return respond(405, { ok: false, error: 'Method not allowed.' });
      return respond(...(await backup(request, env)));
    } catch (err) {
      // Log only the error type/message (never request bodies or secrets).
      console.error('worker error:', redact(String(err && err.message), env));
      return respond(500, { ok: false, error: 'Unexpected server error.' });
    }
  },
};

// ---------------------------------------------------------------------------

async function health(env) {
  const me = await telegram(env, 'getMe');
  if (!me.ok) return { ok: false, error: 'Telegram rejected the bot token. Check TELEGRAM_BOT_TOKEN.' };
  const chat = await telegram(env, 'getChat', { chat_id: env.TELEGRAM_CHAT_ID });
  if (!chat.ok) return { ok: false, error: 'The bot cannot reach the configured chat. Send /start to your bot and check TELEGRAM_CHAT_ID.' };
  return { ok: true, bot: me.result.username, chat: true };
}

async function backup(request, env) {
  const max = Math.min(Number(env.MAX_BACKUP_BYTES) || DEFAULT_MAX, TELEGRAM_MAX);

  const declared = Number(request.headers.get('Content-Length') || 0);
  if (declared && declared > max + 64 * 1024) return [413, { ok: false, error: `Backup is larger than the ${Math.round(max / 1048576)} MB limit.` }];

  const type = request.headers.get('Content-Type') || '';
  if (!type.toLowerCase().startsWith('multipart/form-data')) return [415, { ok: false, error: 'Expected a multipart/form-data upload.' }];

  let form;
  try { form = await request.formData(); } catch { return [400, { ok: false, error: 'Could not read the upload.' }]; }

  const file = form.get('file');
  if (!file || typeof file === 'string') return [400, { ok: false, error: 'No backup file was attached.' }];
  if (file.size === 0) return [400, { ok: false, error: 'The backup file is empty.' }];
  if (file.size > max) return [413, { ok: false, error: `Backup is larger than the ${Math.round(max / 1048576)} MB limit.` }];

  const gz = /\.gz$/i.test(file.name || '');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let summary = '';

  if (gz) {
    if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return [400, { ok: false, error: 'The compressed backup is not valid gzip data.' }];
  } else {
    // Validate that this is a genuine TMS JSON backup.
    let data;
    try { data = JSON.parse(new TextDecoder().decode(bytes)); } catch { return [400, { ok: false, error: 'The backup is not valid JSON.' }]; }
    if (!data || data.format !== 'tms-backup' || typeof data.data !== 'object' || !data.backupAt) {
      return [400, { ok: false, error: 'This is not a Tailor Management System backup.' }];
    }
    const c = data.counts || {};
    summary = `Customers ${c.customers ?? 0} · Orders ${c.orders ?? 0} · Invoices ${c.invoices ?? 0} · Payments ${c.payments ?? 0}`;
  }

  // Safe filename: only our own pattern is accepted, otherwise a timestamped default.
  const safeName = /^TMS_Backup_[\w-]{6,40}\.json(\.gz)?$/.test(file.name || '')
    ? file.name
    : `TMS_Backup_${utcStamp()}.json${gz ? '.gz' : ''}`;

  // Optional metadata from the app (business name only; no customer data in the caption).
  let business = '';
  try { business = String(JSON.parse(String(form.get('meta') || '{}')).business || '').slice(0, 60); } catch { /* ignore */ }

  const caption = [
    '🧵 Tailor Management System backup',
    business && `Shop: ${business}`,
    `Created: ${new Date().toISOString().replace('T', ' ').slice(0, 16)} UTC`,
    `Size: ${(bytes.length / 1024).toFixed(1)} KB${gz ? ' (gzip)' : ''}`,
    summary,
    'Restore: download this file and use Backup & Restore → Restore in the app.',
  ].filter(Boolean).join('\n');

  const tg = new FormData();
  tg.append('chat_id', env.TELEGRAM_CHAT_ID);
  tg.append('caption', caption.slice(0, 1000));
  tg.append('document', new Blob([bytes], { type: gz ? 'application/gzip' : 'application/json' }), safeName);

  const res = await telegram(env, 'sendDocument', tg);
  if (!res.ok) {
    return [502, { ok: false, error: `Telegram did not accept the backup${res.description ? `: ${redact(res.description, env)}` : '.'}` }];
  }
  return [200, { ok: true, messageId: res.result?.message_id, filename: safeName, size: bytes.length }];
}

// ---------------------------------------------------------------------------

async function telegram(env, method, body) {
  const init = { method: 'POST' };
  if (body instanceof FormData) init.body = body;
  else if (body) { init.body = JSON.stringify(body); init.headers = { 'Content-Type': 'application/json' }; }
  let res;
  try {
    res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, init);
  } catch {
    return { ok: false, description: 'Could not reach Telegram.' };
  }
  try { return await res.json(); } catch { return { ok: false, description: `HTTP ${res.status}` }; }
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  const allowed = String(env.ALLOWED_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
  const base = { 'Vary': 'Origin' };
  if (!origin) return base; // non-browser client (e.g. curl): no CORS headers needed
  if (!allowed.includes(origin) && !allowed.includes('*')) return null;
  return {
    ...base,
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'X-API-Key, Content-Type',
    'Access-Control-Max-Age': '86400',
  };
}

function json(status, body, cors) {
  // Requests from a disallowed browser origin get no CORS headers, so the browser blocks them.
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(cors || {}) },
  });
}

async function allowRequest(env, ip) {
  if (env.RATE_LIMITER && typeof env.RATE_LIMITER.limit === 'function') {
    const { success } = await env.RATE_LIMITER.limit({ key: ip });
    return success;
  }
  // Best-effort fallback (per Worker isolate, resets when the isolate is recycled).
  const now = Date.now();
  const b = memoryBuckets.get(ip);
  if (!b || now > b.reset) { memoryBuckets.set(ip, { count: 1, reset: now + RATE_WINDOW_MS }); return true; }
  b.count++;
  if (memoryBuckets.size > 5000) memoryBuckets.clear();
  return b.count <= RATE_LIMIT;
}

/** Constant-time string comparison via SHA-256 digests. */
async function safeEqual(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  const x = new Uint8Array(ha), y = new Uint8Array(hb);
  let diff = a.length === 0 ? 1 : 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

/** UTC timestamp like 2026-12-08_110000 for filenames. */
function utcStamp() {
  const iso = new Date().toISOString();
  return `${iso.slice(0, 10)}_${iso.slice(11, 19).replace(/:/g, '')}`;
}

/** Remove any accidental secret occurrences from text. */
function redact(text, env) {
  let t = String(text || '');
  for (const s of [env.TELEGRAM_BOT_TOKEN, env.BACKUP_API_KEY]) if (s) t = t.split(s).join('[redacted]');
  return t.slice(0, 300);
}

// Exported for tests only.
export const _internal = { safeEqual, corsHeaders, memoryBuckets };
