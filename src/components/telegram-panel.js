// Telegram backup configuration + status panel (used in Backup & Restore and Settings).
import * as db from '../services/storage.js';
import { testConnection, sendBackup } from '../services/telegram-backup.js';
import { toast, handleError, openModal, badge } from './ui.js';
import { icon } from '../utils/icons.js';
import { esc, fmtDateTime, fmtBytes } from '../utils/format.js';
import { t } from '../i18n/i18n.js';

export function telegramInstructions() {
  openModal({
    title: t('Telegram Backup Setup'), size: 'lg',
    body: `<div class="stack sm">
      <div class="callout">${icon('shield', 18)}<p>${t('Your Telegram <strong>bot token never goes into this app</strong>. It is stored only as a secret in your own Cloudflare Worker. The app only knows the Worker URL and a separate backup API key.')}</p></div>
      <h3 class="card-title">${t('1. Create a Telegram bot')}</h3>
      <ol class="steps"><li>${t('In Telegram, open <strong>@BotFather</strong> and send <code>/newbot</code>.')}</li><li>${t('Choose a name and username. BotFather replies with a <strong>bot token</strong> — keep it secret.')}</li><li>${t('Open a chat with your new bot and press <strong>Start</strong> (send any message).')}</li></ol>
      <h3 class="card-title">${t('2. Find your private chat ID')}</h3>
      <ol class="steps"><li>${t('Open <code>https://api.telegram.org/bot&lt;YOUR_TOKEN&gt;/getUpdates</code> in a browser after messaging the bot.')}</li><li>${t('Find <code>"chat":{"id": 123456789 …}</code> — that number is your chat ID. (Alternatively message <strong>@userinfobot</strong>.)')}</li></ol>
      <h3 class="card-title">${t('3. Deploy the Cloudflare Worker')}</h3>
      <ol class="steps"><li>${t('Install Wrangler: <code>npm install -g wrangler</code> and run <code>wrangler login</code>.')}</li><li>${t('In the project\'s <code>cloudflare-worker/</code> folder run:')}<div class="code-block mt-2">wrangler secret put TELEGRAM_BOT_TOKEN
wrangler secret put TELEGRAM_CHAT_ID
wrangler secret put BACKUP_API_KEY
wrangler deploy</div></li><li>${t('For <code>BACKUP_API_KEY</code> use a long random string (e.g. from a password manager).')}</li><li>${t('Set <code>ALLOWED_ORIGIN</code> in <code>wrangler.toml</code> to your site, e.g. <code>https://tailor.example.com</code>.')}</li></ol>
      <h3 class="card-title">${t('4. Configure this app')}</h3>
      <ol class="steps"><li>${t('Paste the Worker URL (e.g. <code>https://tms-backup.yourname.workers.dev</code>) and the same backup API key below.')}</li><li>${t('Press <strong>Test Connection</strong>, then <strong>Backup Now</strong>.')}</li></ol>
      <div class="callout callout-warning">${icon('triangle-alert', 18)}<div><p>${t('Telegram backup is <strong>one-way</strong>. To restore, download the JSON file from your Telegram chat and use <strong>Backup &amp; Restore → Restore</strong>.')}</p><p>${t('The backup API key is stored in this browser so the app can send backups. Anyone with access to this browser could read it; it only allows sending backups to your chat, and you can rotate it any time with <code>wrangler secret put BACKUP_API_KEY</code>.')}</p></div></div>
      <p class="muted">${t('Full details are in the project README.')}</p></div>`,
  });
}

export function telegramPanelHTML() {
  const tg = db.getSettings().telegram;
  const m = db.getMeta().telegram || {};
  const configured = !!(tg.endpoint && tg.apiKey);
  const status = !tg.enabled ? badge(t('Disabled'), 'muted') : !configured ? badge(t('Not configured'), 'warning') : m.lastResult === 'failed' ? badge(t('Last backup failed'), 'danger') : m.connected ? badge(t('Connected'), 'success') : badge(t('Not tested'), 'neutral');
  return `<div class="card card-pad" id="tg-panel">
    <div class="row-between mb-2"><h2 class="card-title row">${icon('send', 20)} ${t('Telegram Backup')}</h2>${status}</div>
    <p class="muted sm mb-4">${t('Optional. Sends a JSON backup to your private Telegram chat through your own Cloudflare Worker. The app works normally without it.')}</p>
    <div class="status-panel mb-4">
      <div><span>${t('Status')}</span><strong>${!tg.enabled ? t('Disabled') : configured ? (m.connected ? t('Connected') : t('Configured')) : t('Not configured')}</strong></div>
      <div><span>${t('Last Backup')}</span><strong>${m.lastSuccessAt ? fmtDateTime(m.lastSuccessAt) : '—'}</strong></div>
      <div><span>${t('Backup Size')}</span><strong>${m.lastSize ? fmtBytes(m.lastSize) : '—'}</strong></div>
      <div><span>${t('Last Result')}</span><strong class="${m.lastResult === 'failed' ? 'text-danger' : m.lastResult === 'success' ? 'text-success' : ''}">${m.lastResult === 'success' ? t('Successful') : m.lastResult === 'failed' ? t('Failed') : '—'}</strong></div>
    </div>
    ${m.lastResult === 'failed' && m.lastError ? `<div class="callout callout-danger mb-4">${icon('circle-alert', 18)}<p>${esc(m.lastError)}</p></div>` : ''}
    <form id="tg-form" class="form" autocomplete="off">
      <label class="check"><input type="checkbox" name="enabled" ${tg.enabled ? 'checked' : ''}><span>${t('Enable Telegram backup')}</span></label>
      <div class="grid-2">
        <div class="field"><label class="label" for="tg-ep">${t('Telegram Backup Endpoint (Worker URL)')}</label><input id="tg-ep" name="endpoint" type="url" inputmode="url" placeholder="https://tms-backup.yourname.workers.dev" value="${esc(tg.endpoint)}"></div>
        <div class="field"><label class="label" for="tg-key">${t('Backup API Key')}</label><input id="tg-key" name="apiKey" type="password" autocomplete="new-password" placeholder="${tg.apiKey ? t('•••••••• (saved — leave blank to keep)') : t('Same value as BACKUP_API_KEY')}" value=""></div>
      </div>
      <div class="row">
        <button type="submit" class="btn btn-secondary">${icon('save', 18)}<span>${t('Save')}</span></button>
        <button type="button" class="btn btn-secondary" data-tg="test">${icon('wifi', 18)}<span>${t('Test Connection')}</span></button>
        <button type="button" class="btn btn-primary" data-tg="backup" ${tg.enabled && configured ? '' : 'disabled'}>${icon('cloud-upload', 18)}<span>${t('Backup Now')}</span></button>
        <button type="button" class="btn btn-ghost" data-tg="help">${icon('info', 18)}<span>${t('View Backup Instructions')}</span></button>
      </div>
    </form></div>`;
}

/** Bind the panel inside a container. */
export function bindTelegramPanel(root, onChange = () => {}) {
  const form = root.querySelector('#tg-form');
  if (!form) return;
  const read = () => {
    const d = Object.fromEntries(new FormData(form));
    const cur = db.getSettings().telegram;
    return { enabled: form.querySelector('[name=enabled]').checked, endpoint: (d.endpoint || '').trim(), apiKey: d.apiKey ? d.apiKey.trim() : cur.apiKey };
  };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = read();
    if (v.endpoint && !/^https:\/\//i.test(v.endpoint) && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(v.endpoint)) { handleError(new Error(t('The endpoint must start with https://'))); return; }
    try { db.updateSettings({ telegram: v }); toast(t('Telegram settings saved')); onChange(); } catch (err) { handleError(err); }
  });
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-tg]');
    if (!b) return;
    if (b.dataset.tg === 'help') { telegramInstructions(); return; }
    b.disabled = true;
    const label = b.innerHTML;
    b.innerHTML = `<span class="splash-bar" style="width:40px"><span></span></span>`;
    try {
      if (b.dataset.tg === 'test') {
        // Save what was typed so the values are kept whatever the result of the test.
        const v = read();
        db.updateSettings({ telegram: v });
        const r = await testConnection({ endpoint: v.endpoint, apiKey: v.apiKey });
        toast(r.bot ? t('Connected to @{bot}. Telegram backup is ready.', { bot: r.bot }) : t('Connected. Telegram backup is ready.'));
      } else {
        const r = await sendBackup();
        toast(t('Backup sent to Telegram ({size})', { size: fmtBytes(r.size) }));
      }
    } catch (err) {
      if (b.dataset.tg === 'test') db.updateMeta({ telegram: { connected: false } });
      handleError(err);
    } finally {
      b.disabled = false;
      b.innerHTML = label;
      onChange();
    }
  });
}
