// Global search / command palette (Ctrl+K).
import * as db from '../services/storage.js';
import { openModal } from './ui.js';
import { icon } from '../utils/icons.js';
import { esc, money, fmtDate } from '../utils/format.js';
import { searchCustomers } from '../services/customer.js';
import { searchOrders } from '../services/order.js';
import { searchInvoices } from '../services/invoice.js';
import { searchPayments } from '../services/payment.js';
import { statusLabel } from '../services/seed.js';
import { NAV } from '../app/nav.js';
import { t } from '../i18n/i18n.js';

function results(q) {
  const s = q.trim();
  const groups = [];
  if (!s) {
    const hist = db.ui.get('searchHistory', []);
    if (hist.length) groups.push({ title: t('Recent searches'), items: hist.map((h) => ({ icon: 'history', label: h, fill: h })) });
    const recent = db.ui.get('recentCustomers', []).map((id) => db.getById('customers', id)).filter(Boolean).slice(0, 5);
    if (recent.length) groups.push({ title: t('Recently viewed customers'), items: recent.map((c) => ({ icon: 'user', label: c.name, sub: c.code, href: `#/customers/${c.id}` })) });
    groups.push({ title: t('Go to'), items: NAV.map((n) => ({ icon: n.icon, label: t(n.label), href: n.href })) });
    return groups;
  }
  const lc = s.toLowerCase();
  const nav = NAV.filter((n) => n.label.toLowerCase().includes(lc) || t(n.label).toLowerCase().includes(lc)).map((n) => ({ icon: n.icon, label: t(n.label), sub: t('Page'), href: n.href }));
  const cust = searchCustomers(s, { includeArchived: true }).slice(0, 6).map((c) => ({ icon: 'user', label: c.name, sub: [c.code, c.phone, c.status === 'archived' ? t('Archived') : ''].filter(Boolean).join(' · '), href: `#/customers/${c.id}` }));
  const ord = searchOrders(s).slice(0, 6).map((o) => ({ icon: 'clipboard-list', label: `${o.number} — ${db.getById('customers', o.customerId)?.name || o.customerSnapshot?.name || ''}`, sub: `${statusLabel(o.status)} · ${t('Due {date}', { date: fmtDate(o.dueDate) })} · ${money(o.total)}`, href: `#/orders/${o.id}` }));
  const inv = searchInvoices(s).slice(0, 5).map((i) => ({ icon: 'file-text', label: `${i.number} — ${i.customerSnapshot?.name || ''}`, sub: `${fmtDate(i.date)} · ${money(i.total)}`, href: `#/invoices/${i.id}` }));
  const pay = searchPayments(s).slice(0, 5).map((p) => ({ icon: 'receipt', label: `${p.number} — ${db.getById('customers', p.customerId)?.name || ''}`, sub: `${fmtDate(p.date)} · ${money(p.amount)}`, href: `#/payments?view=${p.id}` }));
  if (nav.length) groups.push({ title: t('Pages'), items: nav });
  if (cust.length) groups.push({ title: t('Customers'), items: cust });
  if (ord.length) groups.push({ title: t('Orders'), items: ord });
  if (inv.length) groups.push({ title: t('Invoices'), items: inv });
  if (pay.length) groups.push({ title: t('Payments'), items: pay });
  return groups;
}

export function openSearch() {
  openModal({
    title: t('Search'), size: 'md', className: 'palette',
    body: `<div class="palette-input">${icon('search', 20)}<input type="search" id="pal-q" placeholder="${t('Search customers, orders, invoices, payments…')}" autocomplete="off" autofocus aria-label="${t('Search')}"></div><div class="palette-results" id="pal-res" role="listbox"></div>`,
    onMount(el, close) {
      const input = el.querySelector('#pal-q');
      const res = el.querySelector('#pal-res');
      let flat = [], active = 0;
      const render = () => {
        const groups = results(input.value);
        flat = groups.flatMap((g) => g.items);
        active = 0;
        let i = 0;
        res.innerHTML = groups.length ? groups.map((g) => `<div class="pal-group"><div class="pal-title">${esc(g.title)}</div>${g.items.map((it) => `<button type="button" class="pal-item ${i === 0 ? 'active' : ''}" data-i="${i++}" role="option">${icon(it.icon, 18)}<span class="pal-text"><span>${esc(it.label)}</span>${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span>${icon('arrow-right', 16, 'pal-go')}</button>`).join('')}</div>`).join('')
          : `<div class="pal-empty">${t('No results for “{q}”.', { q: esc(input.value) })}</div>`;
      };
      const go = (i) => {
        const it = flat[i];
        if (!it) return;
        if (it.fill) { input.value = it.fill; render(); return; }
        if (input.value.trim()) {
          const h = db.ui.get('searchHistory', []).filter((x) => x !== input.value.trim());
          h.unshift(input.value.trim());
          db.ui.set('searchHistory', h.slice(0, 6));
        }
        close();
        location.hash = it.href;
      };
      input.addEventListener('input', render);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          active = Math.max(0, Math.min(flat.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)));
          res.querySelectorAll('.pal-item').forEach((b, i) => { b.classList.toggle('active', i === active); if (i === active) b.scrollIntoView({ block: 'nearest' }); });
        } else if (e.key === 'Enter') { e.preventDefault(); go(active); }
      });
      res.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) go(+b.dataset.i); });
      render();
    },
  });
}
