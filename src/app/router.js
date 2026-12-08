// Minimal hash router. Each page module exports `render(container, ctx)`.
// A fresh container is created for every render so page event listeners never leak.
// Pages re-render automatically after data changes unless they export `autoRefresh = false`.
import * as db from '../services/storage.js';
import { handleError, hasOpenModal, closeAllModals } from '../components/ui.js';
import { t } from '../i18n/i18n.js';
import { esc } from '../utils/format.js';

const routes = [
  ['/dashboard', () => import('../pages/dashboard.js')],
  ['/customers', () => import('../pages/customers.js')],
  ['/customers/:id', () => import('../pages/customer-profile.js')],
  ['/measurements', () => import('../pages/measurements.js')],
  ['/orders', () => import('../pages/orders.js')],
  ['/orders/new', () => import('../pages/order-form.js')],
  ['/orders/:id', () => import('../pages/order-detail.js')],
  ['/orders/:id/edit', () => import('../pages/order-form.js')],
  ['/production', () => import('../pages/production.js')],
  ['/catalog', () => import('../pages/catalog.js')],
  ['/invoices', () => import('../pages/invoices.js')],
  ['/invoices/:id', () => import('../pages/invoice-detail.js')],
  ['/payments', () => import('../pages/payments.js')],
  ['/expenses', () => import('../pages/expenses.js')],
  ['/reports', () => import('../pages/reports.js')],
  ['/backup', () => import('../pages/backup.js')],
  ['/settings', () => import('../pages/settings.js')],
  ['/more', () => import('../pages/more.js')],
];

function match(path) {
  for (const [pattern, loader] of routes) {
    const pp = pattern.split('/'), xp = path.split('/');
    if (pp.length !== xp.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < pp.length; i++) {
      if (pp[i].startsWith(':')) {
        if (['new'].includes(xp[i])) { ok = false; break; }
        params[pp[i].slice(1)] = decodeURIComponent(xp[i]);
      } else if (pp[i] !== xp[i]) { ok = false; break; }
    }
    if (ok) return { pattern, loader, params };
  }
  return null;
}

export function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/dashboard';
  const [path, qs = ''] = raw.split('?');
  return { path: path.replace(/\/$/, '') || '/dashboard', query: Object.fromEntries(new URLSearchParams(qs)) };
}

let current = null;   // { module, params, query, path }
let renderToken = 0;
let onRoute = () => {};

export function setRouteListener(fn) { onRoute = fn; }

export function navigate(hash) {
  if (location.hash === hash) refresh();
  else location.hash = hash;
}

/** Update the query string without adding history entries or re-rendering. */
export function setQuery(params) {
  const { path, query } = parseHash();
  const q = new URLSearchParams({ ...query, ...params });
  for (const [k, v] of [...q.entries()]) if (v === '' || v === null || v === 'undefined') q.delete(k);
  const s = q.toString();
  history.replaceState(null, '', `#${path}${s ? '?' + s : ''}`);
  if (current) current.query = Object.fromEntries(q);
}

async function renderRoute({ preserveScroll = false } = {}) {
  const token = ++renderToken;
  const { path, query } = parseHash();
  const m = match(path);
  const view = document.getElementById('view');
  if (!m) { location.replace('#/dashboard'); return; }
  let mod;
  try { mod = await m.loader(); } catch (e) { handleError(new Error(t('Could not load this page.') + (navigator.onLine ? '' : ' ' + t('You appear to be offline.')))); console.error(e); return; }
  if (token !== renderToken) return;
  const scrollY = preserveScroll ? window.scrollY : 0;
  const isSame = current && current.path === path;
  current = { module: mod, params: m.params, query, path, pattern: m.pattern };
  const container = document.createElement('div');
  container.className = 'page';
  try {
    await mod.render(container, { params: m.params, query, refresh, navigate, setQuery });
  } catch (e) {
    handleError(e);
    container.innerHTML = `<div class="empty"><h3>${t('Something went wrong')}</h3><p>${esc((e && e.message) || '')}</p><a class="btn btn-primary" href="#/dashboard">${t('Back to Dashboard')}</a></div>`;
  }
  if (token !== renderToken) return;
  view.replaceChildren(container);
  onRoute(current);
  if (preserveScroll) window.scrollTo(0, scrollY);
  else if (!isSame) { window.scrollTo(0, 0); view.focus({ preventScroll: true }); }
}

export function refresh() { return renderRoute({ preserveScroll: true }); }
export const getCurrent = () => current;

export function startRouter() {
  window.addEventListener('hashchange', () => { closeAllModals(); renderRoute(); });
  // Re-render the current page after data changes (batched per frame).
  let pending = false;
  db.subscribe(() => {
    if (pending || !current || current.module.autoRefresh === false) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      // Avoid wiping a page a user is typing in behind an open modal: refresh is still safe since
      // modals live outside the page container.
      if (!hasOpenModal() || current.module.refreshBehindModal !== false) refresh();
    });
  });
  return renderRoute();
}
