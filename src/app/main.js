// Application bootstrap: storage, shell (navigation, quick actions, search, status),
// keyboard shortcuts, theme, PWA service worker, backup reminders and PIN lock.
import * as db from '../services/storage.js';
import { startRouter, setRouteListener, navigate, getCurrent } from './router.js';
import { NAV, BOTTOM_NAV, navKeyFor } from './nav.js';
import { icon } from '../utils/icons.js';
import { esc } from '../utils/format.js';
import { toast, actionSheet, openModal, closeTopModal, hasOpenModal, handleError } from '../components/ui.js';
import { openSearch } from '../components/search.js';
import { openCustomerForm, openMeasurementForm, openPaymentForm, openExpenseForm } from '../components/forms.js';
import { backupStatus, downloadBackup } from '../services/backup.js';
import { isOverdue } from '../services/order.js';
import { lock, startAutoLock } from '../components/lock.js';
import { pinEnabled } from '../services/pin.js';
import { t, td, setLang, getLang, LANGUAGES, missingTranslations } from '../i18n/i18n.js';

const $ = (s) => document.querySelector(s);

// ---------------- Theme ----------------

export function applyTheme() {
  const pref = db.getSettings().appearance.theme || 'system';
  const dark = pref === 'dark' || (pref === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', dark ? '#0B1120' : '#4F46E5'));
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);

// ---------------- Quick actions ----------------

export function quickActions() {
  return actionSheet(t('Quick actions'), [
    { label: t('New Customer'), icon: 'user-plus', onClick: () => openCustomerForm(null, { onSaved: (c) => navigate(`#/customers/${c.id}`) }) },
    { label: t('New Order'), icon: 'clipboard-list', onClick: () => navigate('#/orders/new') },
    { label: t('New Measurement'), icon: 'ruler', onClick: () => openMeasurementForm({ customerId: currentCustomerId() }) },
    { label: t('Record Payment'), icon: 'wallet', onClick: () => openPaymentForm({ orderId: currentOrderId() }) },
    { label: t('Add Expense'), icon: 'banknote', onClick: () => openExpenseForm() },
  ]);
}

function currentCustomerId() {
  const c = getCurrent();
  return c?.pattern === '/customers/:id' ? c.params.id : '';
}
function currentOrderId() {
  const c = getCurrent();
  return c?.pattern === '/orders/:id' ? c.params.id : '';
}

// ---------------- Shell rendering ----------------

function navBadges() {
  const orders = db.getAll('orders');
  return {
    orders: orders.filter((o) => isOverdue(o)).length,
    production: orders.filter((o) => o.status === 'ready').length,
  };
}

function renderSidebar() {
  const active = navKeyFor(getCurrent()?.path || '/dashboard');
  const badges = navBadges();
  const groups = { main: t('Workspace'), finance: t('Finance'), system: t('System') };
  $('#side-nav').innerHTML = Object.entries(groups).map(([g, title]) => `
    <div class="nav-group"><div class="nav-group-title">${title}</div>
    ${NAV.filter((n) => n.group === g).map((n) => `<a href="${n.href}" class="nav-item ${active === n.key ? 'active' : ''}" ${active === n.key ? 'aria-current="page"' : ''} title="${esc(t(n.label))}">
      ${icon(n.icon, 20)}<span class="nav-label">${esc(t(n.label))}</span>
      ${badges[n.key] ? `<span class="nav-badge ${n.key === 'orders' ? 'danger' : 'success'}" title="${n.key === 'orders' ? t('Overdue orders') : t('Ready for collection')}">${badges[n.key]}</span>` : ''}
    </a>`).join('')}</div>`).join('');
  $('#brand-name').textContent = td(db.getSettings().business.name) || 'Tailor MS';
  const st = backupStatus();
  $('#sidebar-foot').innerHTML = `<a href="#/backup" class="backup-mini ${st.level}" title="${t('Backup status')}">${icon('hard-drive', 16)}<span>${st.last ? (st.days === 0 ? t('Backed up today') : t('Backed up {n}d ago', { n: st.days })) : t('Never backed up')}</span></a>`;
}

function renderBottomNav() {
  const k = navKeyFor(getCurrent()?.path || '/dashboard');
  const inMore = !BOTTOM_NAV.some((b) => b.key === k);
  $('#bottom-nav').innerHTML = BOTTOM_NAV.map((n) => {
    const active = n.key === k || (n.key === 'more' && inMore);
    return `<a href="${n.href}" class="bn-item ${active ? 'active' : ''}" ${active ? 'aria-current="page"' : ''}>${icon(n.icon, 22)}<span>${esc(t(n.label))}</span></a>`;
  }).join('');
}

function renderBanner() {
  const st = backupStatus();
  const root = $('#banner-root');
  const dismissed = db.ui.get('bannerDismissed') === new Date().toDateString();
  if (dismissed || !(st.warn || st.due)) { root.innerHTML = ''; return; }
  const msg = st.last
    ? (st.days === 1 ? t('Your last backup was 1 day ago.') : t('Your last backup was {n} days ago.', { n: st.days }))
    : t('You have not backed up your data yet.');
  root.innerHTML = `<div class="banner banner-${st.warn ? 'danger' : 'warning'}" role="status">
    ${icon('triangle-alert', 18)}<span><strong>${t('Backup reminder:')}</strong> ${msg} ${t('Data lives only in this browser and can be lost.')}</span>
    <button class="btn btn-sm btn-primary" id="banner-backup" type="button">${icon('download', 16)}<span>${t('Backup now')}</span></button>
    <button class="icon-btn sm" id="banner-x" type="button" aria-label="${t('Dismiss for today')}">${icon('x', 16)}</button></div>`;
  $('#banner-backup').onclick = () => { try { downloadBackup(); toast(t('Backup downloaded')); renderShell(); } catch (e) { handleError(e); } };
  $('#banner-x').onclick = () => { db.ui.set('bannerDismissed', new Date().toDateString()); renderBanner(); };
}

function renderShell() {
  renderSidebar();
  renderBottomNav();
  renderBanner();
}

function setTitle(route) {
  const k = navKeyFor(route.path);
  const n = NAV.find((x) => x.key === k);
  const title = k === 'more' ? t('More') : n ? t(n.label) : 'Tailor MS';
  $('#topbar-title').textContent = title;
  document.title = `${title} · ${td(db.getSettings().business.name) || t('Tailor Management System')}`;
}

// ---------------- Language ----------------

/** Switch the interface language. The page reloads so every screen is rebuilt in the new language. */
export function setLanguage(l) {
  if (!LANGUAGES.some((x) => x.value === l)) return;
  db.updateSettings({ app: { language: l } });
  location.reload();
}

function renderLangBtn() {
  const other = getLang() === 'ms' ? 'en' : 'ms';
  const b = $('#lang-btn');
  b.innerHTML = `${icon('languages', 16)}<span>${getLang() === 'ms' ? 'BM' : 'EN'}</span>`;
  b.title = other === 'ms' ? 'Tukar ke Bahasa Melayu' : 'Switch to English';
  b.setAttribute('aria-label', b.title);
}

/** Static text that lives in index.html. */
function renderStaticText() {
  const set = (sel, prop, val) => { const el = $(sel); if (el) el[prop] = val; };
  set('.skip-link', 'textContent', t('Skip to content'));
  set('.brand-text span', 'textContent', t('Management System'));
  set('.search-trigger-text', 'textContent', t('Search customers, orders, invoices…'));
  const attr = (sel, name, val) => $(sel)?.setAttribute(name, val);
  attr('#sidebar', 'aria-label', t('Main navigation'));
  attr('#sidebar-collapse', 'aria-label', t('Collapse sidebar'));
  attr('#menu-btn', 'aria-label', t('Open menu'));
  attr('#search-btn', 'aria-label', t('Search (Ctrl+K)'));
  attr('#search-btn-m', 'aria-label', t('Search'));
  attr('#bottom-nav', 'aria-label', t('Primary'));
  attr('#fab', 'aria-label', t('Quick actions'));
}

// ---------------- Network status ----------------

function renderNet() {
  const on = navigator.onLine;
  const b = $('#net-badge');
  b.className = `net-badge ${on ? 'online' : 'offline'}`;
  b.innerHTML = `${icon(on ? 'wifi' : 'wifi-off', 14)}<span>${on ? t('Online') : t('Offline')}</span>`;
  b.title = on ? t('Online') : t('Offline — all records still work; Telegram backup is unavailable');
}

// ---------------- Keyboard shortcuts ----------------

function shortcutsHelp() {
  const rows = [['Ctrl / ⌘ + K', 'Search'], ['/', 'Search'], ['Alt + N', 'New order'], ['Alt + C', 'New customer'], ['Alt + M', 'New measurement'], ['Alt + P', 'Record payment'], ['Alt + E', 'Add expense'], [t('G then D / C / O / P'), 'Go to Dashboard / Customers / Orders / Production'], ['Esc', 'Close dialog'], ['?', 'Show this help']];
  openModal({ title: t('Keyboard shortcuts'), size: 'sm', body: `<table class="kbd-table">${rows.map(([k, v]) => `<tr><td><kbd>${esc(k)}</kbd></td><td>${esc(t(v))}</td></tr>`).join('')}</table>` });
}

function bindShortcuts() {
  let gPressed = 0;
  document.addEventListener('keydown', (e) => {
    const typing = e.target.closest('input, textarea, select, [contenteditable]');
    if (e.key === 'Escape' && hasOpenModal()) { if (closeTopModal()) e.preventDefault(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (!hasOpenModal()) openSearch(); return; }
    if (typing || hasOpenModal()) return;
    if (e.altKey && !e.ctrlKey) {
      const k = e.key.toLowerCase();
      const map = { n: () => navigate('#/orders/new'), c: () => openCustomerForm(null, { onSaved: (c) => navigate(`#/customers/${c.id}`) }), m: () => openMeasurementForm({ customerId: currentCustomerId() }), p: () => openPaymentForm({ orderId: currentOrderId() }), e: () => openExpenseForm() };
      if (map[k]) { e.preventDefault(); map[k](); }
      return;
    }
    if (e.ctrlKey || e.metaKey) return;
    if (e.key === '/') { e.preventDefault(); openSearch(); return; }
    if (e.key === '?') { e.preventDefault(); shortcutsHelp(); return; }
    if (e.key === 'g') { gPressed = Date.now(); return; }
    if (Date.now() - gPressed < 1000) {
      const map = { d: '#/dashboard', c: '#/customers', o: '#/orders', p: '#/production', i: '#/invoices', r: '#/reports', s: '#/settings' };
      if (map[e.key]) { navigate(map[e.key]); gPressed = 0; }
    }
  });
}

// ---------------- Service worker / install ----------------

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol === 'file:') return;
  navigator.serviceWorker.register('./service-worker.js').then((reg) => {
    const promptUpdate = (worker) => {
      toast(t('A new version is available.'), { type: 'info', duration: 0, action: { label: t('Update'), onClick: () => worker.postMessage({ type: 'SKIP_WAITING' }) } });
    };
    if (reg.waiting && navigator.serviceWorker.controller) promptUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) promptUpdate(w);
      });
    });
    // Check for updates periodically while open
    setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
  }).catch((e) => console.warn('Service worker registration failed', e));
  // Reload only when an existing version is replaced (user accepted an update),
  // not when the service worker takes control for the first time.
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading || !hadController) return;
    reloading = true;
    location.reload();
  });
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  window.__installPrompt = e;
  document.dispatchEvent(new CustomEvent('tms:installable'));
});

export async function promptInstall() {
  const p = window.__installPrompt;
  if (!p) return false;
  p.prompt();
  const r = await p.userChoice;
  window.__installPrompt = null;
  return r.outcome === 'accepted';
}

// ---------------- Boot ----------------

function boot() {
  db.init();
  setLang(db.getSettings().app.language);
  applyTheme();
  renderStaticText();

  $('#menu-btn').innerHTML = icon('menu', 22);
  $('#search-btn .search-trigger-ic').innerHTML = icon('search', 18);
  $('#search-btn-m').innerHTML = icon('search', 22);
  $('#quick-btn').innerHTML = `${icon('plus', 18)}<span>${t('New')}</span>`;
  renderLangBtn();
  $('#lang-btn').onclick = () => setLanguage(getLang() === 'ms' ? 'en' : 'ms');
  $('#fab').innerHTML = icon('plus', 26);
  $('#sidebar-collapse').innerHTML = icon('chevron-left', 18);

  $('#quick-btn').onclick = quickActions;
  $('#fab').onclick = quickActions;
  $('#search-btn').onclick = openSearch;
  $('#search-btn-m').onclick = openSearch;

  // Tablet/mobile drawer and desktop collapse
  const app = $('#app');
  $('#menu-btn').onclick = () => app.classList.toggle('nav-open');
  $('#sidebar-scrim').onclick = () => app.classList.remove('nav-open');
  $('#sidebar-collapse').onclick = () => { app.classList.toggle('nav-collapsed'); db.ui.set('navCollapsed', app.classList.contains('nav-collapsed')); };
  if (db.ui.get('navCollapsed')) app.classList.add('nav-collapsed');
  $('#side-nav').addEventListener('click', (e) => { if (e.target.closest('a')) app.classList.remove('nav-open'); });

  window.addEventListener('online', () => { renderNet(); toast(t('Back online'), { type: 'success' }); });
  window.addEventListener('offline', () => { renderNet(); toast(t('You are offline. You can keep working — data is saved on this device.'), { type: 'warning' }); });
  renderNet();

  setRouteListener((route) => { setTitle(route); renderShell(); });
  let shellPending = false;
  db.subscribe(() => {
    if (shellPending) return;
    shellPending = true;
    requestAnimationFrame(() => { shellPending = false; renderShell(); applyTheme(); });
  });

  bindShortcuts();
  app.hidden = false;
  startRouter().finally(() => {
    $('#splash')?.classList.add('hide');
    setTimeout(() => $('#splash')?.remove(), 400);
  });
  if (pinEnabled()) lock();
  startAutoLock();
  registerSW();

  // Ask the browser to keep our storage (reduces the chance of eviction).
  navigator.storage?.persist?.().catch(() => {});

  // Expose for debugging/tests (no secrets are reachable through this).
  window.TMS = { db, navigate, setLanguage, missingTranslations };
}

try {
  boot();
} catch (e) {
  console.error(e);
  document.body.innerHTML = `<div style="padding:24px;font-family:sans-serif"><h1>${t('Could not start the app')}</h1><p>${esc(e.message)}</p><p>${t('Your data has not been deleted. Try reloading the page.')}</p></div>`;
}
