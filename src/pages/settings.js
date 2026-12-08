import * as db from '../services/storage.js';
import { pageHeader, toast, handleError, confirmDialog, options, openModal } from '../components/ui.js';
import { field } from '../components/forms.js';
import { telegramPanelHTML, bindTelegramPanel } from '../components/telegram-panel.js';
import { icon } from '../utils/icons.js';
import { esc, money, fmtBytes, fmtDate } from '../utils/format.js';
import { formToObject, imageToDataURL } from '../utils/dom.js';
import { formatNumber } from '../utils/id-generator.js';
import { today } from '../utils/date.js';
import { ORDER_STATUSES, PAYMENT_METHODS } from '../services/seed.js';
import { setPin, disablePin, pinEnabled } from '../services/pin.js';
import { safetySnapshot } from '../services/backup.js';
import { APP_VERSION, SCHEMA_VERSION, DB_KEY } from '../services/storage.js';
import { isValidEmail, isValidPhone, ValidationError } from '../utils/validation.js';
import { t, getLang, LANGUAGES } from '../i18n/i18n.js';

export const autoRefresh = false;

const SECTIONS = [
  ['business', 'Business Profile', 'store'], ['invoice', 'Invoice & Numbering', 'file-text'], ['measurement', 'Measurements', 'ruler'],
  ['currency', 'Currency', 'coins'], ['appearance', 'Appearance', 'sun'], ['backup', 'Backup', 'database-backup'],
  ['app', 'Application', 'settings'], ['security', 'Security & Privacy', 'lock'], ['about', 'About', 'info'],
];
let section = 'business';

const save = (label) => `<div class="row mt-4"><button type="submit" class="btn btn-primary">${icon('save', 18)}<span>${label || t('Save Changes')}</span></button></div>`;

function sectionHTML() {
  const s = db.getSettings();
  switch (section) {
    case 'business': return `<form class="form" id="f-business" novalidate>
      <div class="row" style="gap:16px;align-items:center"><div class="logo-preview" id="logo-prev">${s.business.logo ? `<img src="${s.business.logo}" alt="${t('Shop logo')}">` : icon('image', 28)}</div>
        <div class="stack" style="flex:1"><div class="row"><label class="btn btn-secondary btn-sm" style="position:relative">${icon('upload', 16)}<span>${t('Upload logo')}</span><input type="file" id="logo-file" accept="image/*" style="position:absolute;inset:0;opacity:0;cursor:pointer"></label>${s.business.logo ? `<button type="button" class="btn btn-ghost btn-sm" id="logo-rm">${t('Remove')}</button>` : ''}</div><p class="hint">${t('PNG or JPG. Resized automatically to keep storage small. Shown on invoices and receipts.')}</p></div></div>
      <div class="grid-2">
        ${field({ label: t('Business Name'), name: 'name', value: s.business.name, required: true, cls: 'span-2' })}
        ${field({ label: t('Address'), name: 'address', type: 'textarea', value: s.business.address, cls: 'span-2' })}
        ${field({ label: t('Phone'), name: 'phone', type: 'tel', value: s.business.phone })}
        ${field({ label: t('WhatsApp'), name: 'whatsapp', type: 'tel', value: s.business.whatsapp })}
        ${field({ label: t('Email'), name: 'email', type: 'email', value: s.business.email })}
        ${field({ label: t('Website'), name: 'website', value: s.business.website, placeholder: 'www.example.com' })}
        ${field({ label: t('Business Registration No. (optional)'), name: 'regNo', value: s.business.regNo, placeholder: t('e.g. SSM 202601234567') })}
      </div>${save()}</form>`;
    case 'invoice': {
      const i = s.invoice;
      return `<form class="form" id="f-invoice" novalidate>
      <div class="grid-2">
        ${field({ label: t('Order Prefix'), name: 'orderPrefix', value: i.orderPrefix, required: true, attrs: 'maxlength="8"' })}
        ${field({ label: t('Invoice Prefix'), name: 'invoicePrefix', value: i.invoicePrefix, required: true, attrs: 'maxlength="8"' })}
        ${field({ label: t('Receipt Prefix'), name: 'receiptPrefix', value: i.receiptPrefix, required: true, attrs: 'maxlength="8"' })}
        ${field({ label: t('Customer ID Prefix'), name: 'customerPrefix', value: i.customerPrefix, required: true, attrs: 'maxlength="8"' })}
        ${field({ label: t('Numbering Format'), name: 'numberFormat', type: 'select', opts: options([{ value: 'year', label: t('Yearly sequence — {example}', { example: formatNumber(i.invoicePrefix, 1, today().slice(0, 4), 'year') }) }, { value: 'plain', label: t('Continuous — {example}', { example: formatNumber(i.invoicePrefix, 1, '', 'plain') }) }], i.numberFormat), hint: t('Changing the format only affects new documents.') })}
        ${field({ label: t('Default Invoice Due (days)'), name: 'defaultDueDays', type: 'number', value: i.defaultDueDays, attrs: 'min="0" max="365" step="1"' })}
      </div>
      <h3 class="form-section">${t('Tax (optional)')}</h3>
      <label class="check"><input type="checkbox" name="taxEnabled" ${i.taxEnabled ? 'checked' : ''}><span>${t('Add tax to new invoices')}</span></label>
      <div class="grid-2">${field({ label: t('Tax Label'), name: 'taxLabel', value: i.taxLabel, placeholder: 'SST' })}${field({ label: t('Tax Rate (%)'), name: 'taxRate', type: 'number', value: i.taxRate, attrs: 'min="0" max="100" step="0.01"' })}</div>
      <h3 class="form-section">${t('Payments')}</h3>
      <label class="check"><input type="checkbox" name="allowOverpayment" ${i.allowOverpayment ? 'checked' : ''}><span>${t('Always allow overpayment (otherwise must be ticked per payment)')}</span></label>
      <h3 class="form-section">${t('Document Text')}</h3>
      ${field({ label: t('Payment Instructions'), name: 'paymentInstructions', type: 'textarea', value: i.paymentInstructions, placeholder: t('Bank: Maybank 1234 5678 9012 (My Tailor Shop)') })}
      ${field({ label: t('Terms and Conditions'), name: 'terms', type: 'textarea', value: i.terms })}
      ${field({ label: t('Invoice Footer'), name: 'footer', value: i.footer })}
      ${save()}</form>`;
    }
    case 'measurement': return `<form class="form" id="f-measurement">
      ${field({ label: t('Default Measurement Unit'), name: 'unit', type: 'select', opts: options([{ value: 'in', label: t('Inches (in)') }, { value: 'cm', label: t('Centimeters (cm)') }], s.measurement.unit), hint: t('Used for new measurement records. Existing records keep their unit.') })}
      <p class="sm"><a href="#/measurements">${t('Manage measurement templates →')}</a></p>${save()}</form>`;
    case 'currency': return `<form class="form" id="f-currency">
      <div class="grid-2">${field({ label: t('Currency Code'), name: 'code', value: s.currency.code, attrs: 'maxlength="3"', hint: t('Default: MYR') })}${field({ label: t('Currency Symbol'), name: 'symbol', value: s.currency.symbol, attrs: 'maxlength="4"', hint: t('Default: RM') })}</div>
      <p class="muted sm">${t('Preview: {amount}', { amount: `<strong>${money(150)}</strong>` })}</p>${save()}</form>`;
    case 'appearance': return `<form class="form" id="f-appearance">
      <div class="segmented" role="radiogroup" aria-label="${t('Theme')}">${[['light', 'Light', 'sun'], ['dark', 'Dark', 'moon'], ['system', 'System', 'monitor']].map(([v, l, ic]) => `<label><input type="radio" name="theme" value="${v}" ${s.appearance.theme === v ? 'checked' : ''}><span>${icon(ic, 16)}${t(l)}</span></label>`).join('')}</div>
      <p class="hint">${t('System follows your device\'s light/dark setting.')}</p></form>`;
    case 'backup': return `<form class="form mb-4" id="f-backup">
      <div class="grid-2">${field({ label: t('Backup Reminder'), name: 'reminder', type: 'select', opts: options([{ value: 'daily', label: t('Daily') }, { value: 'weekly', label: t('Weekly') }, { value: 'monthly', label: t('Monthly') }, { value: 'manual', label: t('Manual backup only') }], s.backup.reminder) })}
      ${field({ label: t('Warn after (days without backup)'), name: 'warnDays', type: 'number', value: s.backup.warnDays, attrs: 'min="1" max="365"' })}</div>
      <p class="sm"><a href="#/backup">${t('Open Backup &amp; Restore →')}</a></p>${save()}</form>${telegramPanelHTML()}`;
    case 'app': return `<div class="field mb-4" style="max-width:360px"><label class="label" for="app-lang">${icon('languages', 16)} Language / Bahasa</label><select id="app-lang">${options(LANGUAGES, getLang())}</select></div>
      <form class="form" id="f-app">
      <div class="grid-2">
        ${field({ label: t('Date Format'), name: 'dateFormat', type: 'select', opts: options(['DD/MM/YYYY', 'DD MMM YYYY', 'YYYY-MM-DD', 'MM/DD/YYYY'].map((f) => ({ value: f, label: f })), s.app.dateFormat) })}
        ${field({ label: t('Time Format'), name: 'timeFormat', type: 'select', opts: options([{ value: '12h', label: t('12-hour (2:30 PM)') }, { value: '24h', label: t('24-hour (14:30)') }], s.app.timeFormat) })}
        ${field({ label: t('Default Order Status'), name: 'defaultOrderStatus', type: 'select', opts: options(ORDER_STATUSES.filter((x) => ['pending', 'confirmed'].includes(x.key)).map((x) => ({ value: x.key, label: t(x.label) })), s.app.defaultOrderStatus) })}
        ${field({ label: t('Default Payment Method'), name: 'defaultPaymentMethod', type: 'select', opts: options(PAYMENT_METHODS.map((m) => ({ value: m.key, label: t(m.label) })), s.app.defaultPaymentMethod) })}
      </div>${save()}</form>`;
    case 'security': return `
      <div class="callout callout-warning mb-4">${icon('shield', 18)}<div><p><strong>${t('About privacy and security')}</strong></p>
        <p>${t('This is a single-user app. All data stays in this browser — there are no accounts, no analytics and no tracking. Nothing is sent anywhere unless you configure Telegram backup and press Backup.')}</p>
        <p>${t('LocalStorage is <strong>not encrypted</strong>. Anyone who can use this browser profile can read the data. Do not store card numbers or other sensitive payment credentials.')}</p></div></div>
      <form class="form" id="f-pin" autocomplete="off">
        <h3 class="card-title">${t('PIN Lock')} ${pinEnabled() ? `<span class="badge badge-success">${t('On')}</span>` : `<span class="badge badge-muted">${t('Off')}</span>`}</h3>
        <p class="muted sm">${t('Shows a lock screen when the app opens. This is a privacy screen only — it does <strong>not</strong> encrypt data and cannot stop someone with access to the browser\'s developer tools or storage.')}</p>
        <div class="grid-2">
          ${field({ label: pinEnabled() ? t('New PIN (4–8 digits)') : t('PIN (4–8 digits)'), name: 'pin', type: 'password', attrs: 'inputmode="numeric" pattern="[0-9]*" maxlength="8" autocomplete="new-password"' })}
          ${field({ label: t('Confirm PIN'), name: 'pin2', type: 'password', attrs: 'inputmode="numeric" pattern="[0-9]*" maxlength="8" autocomplete="new-password"' })}
          ${field({ label: t('Auto-lock after inactivity'), name: 'autoLock', type: 'select', opts: options([{ value: '0', label: t('Never (only on app open)') }, { value: '5', label: t('5 minutes') }, { value: '15', label: t('15 minutes') }, { value: '30', label: t('30 minutes') }, { value: '60', label: t('1 hour') }], String(s.security.autoLockMinutes || 0)) })}
        </div>
        <div class="row"><button type="submit" class="btn btn-primary">${icon('lock', 18)}<span>${pinEnabled() ? t('Change PIN') : t('Enable PIN Lock')}</span></button>${pinEnabled() ? `<button type="button" class="btn btn-ghost text-danger" id="pin-off">${t('Disable PIN')}</button><button type="button" class="btn btn-secondary" id="lock-now">${icon('lock', 18)}<span>${t('Lock now')}</span></button>` : ''}</div>
      </form>`;
    case 'about': {
      const u = db.usage();
      return `<div class="stack">
        <dl class="kv"><dt>${t('Application')}</dt><dd>${t('Tailor Management System')}</dd><dt>${t('Version')}</dt><dd>${t('{version} (schema {schema})', { version: APP_VERSION, schema: SCHEMA_VERSION })}</dd><dt>${t('Data created')}</dt><dd>${fmtDate(db.getMeta().createdAt)}</dd><dt>${t('Storage used')}</dt><dd>${fmtBytes(u.used)}</dd><dt>${t('Offline support')}</dt><dd>${'serviceWorker' in navigator && navigator.serviceWorker.controller ? t('Active') : t('Will activate after reload')}</dd></dl>
        <div class="row"><button class="btn btn-secondary" id="install-btn" ${window.__installPrompt ? '' : 'hidden'}>${icon('download', 18)}<span>${t('Install App')}</span></button><button class="btn btn-secondary" id="shortcuts-btn">${icon('keyboard', 18)}<span>${t('Keyboard shortcuts')}</span></button></div>
        <p class="muted sm">${t('To install on iPhone/iPad: open in Safari → Share → <em>Add to Home Screen</em>. On Android/desktop Chrome or Edge: use the install icon in the address bar or the button above.')}</p>
        <div class="card card-pad" style="border-color:var(--danger)">
          <h3 class="card-title text-danger">${t('Danger Zone')}</h3>
          <p class="muted sm">${t('Erase all business data on this device and start fresh. A safety snapshot and a backup download are made first.')}</p>
          <button class="btn btn-danger-soft" id="reset-all">${icon('trash-2', 18)}<span>${t('Erase All Data')}</span></button>
        </div></div>`;
    }
  }
  return '';
}

export async function render(el, { refresh }) {
  const meta = SECTIONS.find((x) => x[0] === section);
  el.innerHTML = `
    ${pageHeader({ title: t('Settings'), subtitle: t('Shop details, documents, preferences and security') })}
    <div class="settings-layout">
      <nav class="settings-nav" aria-label="${t('Settings sections')}">${SECTIONS.map(([k, l, ic]) => `<a href="javascript:void 0" data-sec="${k}" class="${section === k ? 'active' : ''}" ${section === k ? 'aria-current="true"' : ''}>${icon(ic, 18)}<span>${esc(t(l))}</span></a>`).join('')}</nav>
      <section class="card card-pad settings-section"><h2>${esc(t(meta[1]))}</h2><p class="muted sm">${t({
        business: 'Shown on invoices, receipts and order slips.', invoice: 'Document numbering, tax and text printed on invoices.', measurement: 'Units for body measurements.', currency: 'Malaysian Ringgit (RM) by default.', appearance: 'Light, dark or follow the system.', backup: 'Reminders and optional Telegram cloud backup.', app: 'Formats and defaults.', security: 'Optional PIN lock and privacy information.', about: 'Version, installation and data reset.' }[section])}</p>
      <div class="mt-4">${sectionHTML()}</div></section>
    </div>`;

  el.querySelector('.settings-nav').addEventListener('click', (e) => {
    const a = e.target.closest('[data-sec]');
    if (a) { e.preventDefault(); section = a.dataset.sec; refresh(); }
  });

  const onForm = (id, fn) => el.querySelector(id)?.addEventListener('submit', (e) => {
    e.preventDefault();
    Promise.resolve().then(() => fn(formToObject(e.target), e.target)).catch((err) => handleError(err, e.target));
  });

  onForm('#f-business', (d) => {
    if (!d.name) throw new ValidationError([{ field: 'name', message: t('Business name is required.') }]);
    if (!isValidPhone(d.phone)) throw new ValidationError([{ field: 'phone', message: t('Phone number format is not valid.') }]);
    if (!isValidPhone(d.whatsapp)) throw new ValidationError([{ field: 'whatsapp', message: t('WhatsApp number format is not valid.') }]);
    if (!isValidEmail(d.email)) throw new ValidationError([{ field: 'email', message: t('Email address is not valid.') }]);
    db.updateSettings({ business: d }); toast(t('Business profile saved')); refresh();
  });
  el.querySelector('#logo-file')?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      if (!file.type.startsWith('image/')) throw new Error(t('Please choose an image file.'));
      const logo = await imageToDataURL(file, 240);
      db.updateSettings({ business: { logo } }); toast(t('Logo updated')); refresh();
    } catch (err) { handleError(err); }
  });
  el.querySelector('#logo-rm')?.addEventListener('click', () => { db.updateSettings({ business: { logo: '' } }); toast(t('Logo removed')); refresh(); });

  onForm('#f-invoice', (d) => {
    for (const k of ['orderPrefix', 'invoicePrefix', 'receiptPrefix', 'customerPrefix']) {
      d[k] = String(d[k] || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!d[k]) throw new ValidationError([{ field: k, message: t('Prefix is required (letters/numbers only).') }]);
    }
    if (d.taxRate < 0 || d.taxRate > 100) throw new ValidationError([{ field: 'taxRate', message: t('Tax rate must be between 0 and 100.') }]);
    db.updateSettings({ invoice: { ...d, taxRate: Number(d.taxRate) || 0, defaultDueDays: Math.max(0, Number(d.defaultDueDays) || 0) } }); toast(t('Invoice settings saved')); refresh();
  });
  onForm('#f-measurement', (d) => { db.updateSettings({ measurement: d }); toast(t('Measurement settings saved')); });
  onForm('#f-currency', (d) => {
    if (!d.symbol) throw new ValidationError([{ field: 'symbol', message: t('Currency symbol is required.') }]);
    db.updateSettings({ currency: { code: (d.code || 'MYR').toUpperCase(), symbol: d.symbol } }); toast(t('Currency saved')); refresh();
  });
  el.querySelector('#f-appearance')?.addEventListener('change', (e) => { db.updateSettings({ appearance: { theme: e.target.value } }); toast(t('Theme updated')); });
  onForm('#f-backup', (d) => { db.updateSettings({ backup: { reminder: d.reminder, warnDays: Math.max(1, Number(d.warnDays) || 7) } }); toast(t('Backup settings saved')); });
  if (section === 'backup') bindTelegramPanel(el, refresh);
  onForm('#f-app', (d) => { db.updateSettings({ app: d }); toast(t('Application settings saved')); refresh(); });
  onForm('#f-pin', async (d) => {
    if (d.pin || d.pin2 || !pinEnabled()) {
      if (d.pin !== d.pin2) throw new ValidationError([{ field: 'pin2', message: t('PINs do not match.') }]);
      try { await setPin(d.pin || '', d.autoLock); } catch (err) { handleError(new ValidationError([{ field: 'pin', message: err.message }]), el.querySelector('#f-pin')); return; }
      toast(t('PIN lock enabled'));
    } else {
      db.updateSettings({ security: { autoLockMinutes: Number(d.autoLock) || 0 } });
      toast(t('Auto-lock updated'));
    }
    refresh();
  });
  el.querySelector('#pin-off')?.addEventListener('click', async () => {
    if (await confirmDialog({ title: t('Disable PIN lock?'), message: t('The app will open without asking for a PIN.'), confirmText: t('Disable') })) { disablePin(); toast(t('PIN lock disabled')); refresh(); }
  });
  el.querySelector('#app-lang')?.addEventListener('change', async (e) => { const { setLanguage } = await import('../app/main.js'); setLanguage(e.target.value); });
  el.querySelector('#lock-now')?.addEventListener('click', () => import('../components/lock.js').then((m) => m.lock()));
  el.querySelector('#install-btn')?.addEventListener('click', async () => { const { promptInstall } = await import('../app/main.js'); if (await promptInstall()) toast(t('App installed')); });
  el.querySelector('#shortcuts-btn')?.addEventListener('click', () => document.dispatchEvent(new KeyboardEvent('keydown', { key: '?' })));
  el.querySelector('#reset-all')?.addEventListener('click', () => {
    openModal({
      title: t('Erase all data?'), size: 'sm',
      body: `<form id="rs-form" class="form"><p class="muted">${t('This permanently deletes every customer, order, invoice, payment and expense on this device. Type <strong>DELETE</strong> to confirm.')}</p><input name="c" autocomplete="off" aria-label="${t('Type DELETE to confirm')}"></form>`,
      footer: `<button class="btn btn-ghost" data-close>${t('Cancel')}</button><button class="btn btn-danger" type="submit" form="rs-form">${t('Erase Everything')}</button>`,
      onMount(m, close) {
        m.querySelector('form').onsubmit = async (e) => {
          e.preventDefault();
          if (m.querySelector('[name=c]').value.trim() !== 'DELETE') { handleError(new Error(t('Type DELETE to confirm.'))); return; }
          try {
            await safetySnapshot('Before erase all data', { downloadCopy: true });
            localStorage.removeItem(DB_KEY);
            close();
            location.hash = '#/dashboard';
            location.reload();
          } catch (err) { handleError(err); }
        };
      },
    });
  });
  document.addEventListener('tms:installable', () => { const b = el.querySelector('#install-btn'); if (b) b.hidden = false; }, { once: true });
}
