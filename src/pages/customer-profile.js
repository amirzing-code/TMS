import * as db from '../services/storage.js';
import { emptyState, badge, toast, handleError } from '../components/ui.js';
import { openCustomerForm, openMeasurementForm, openPaymentForm } from '../components/forms.js';
import { orderStatusBadge, payBadge, invoiceBadge } from '../components/badges.js';
import { measurementCard, bindMeasurementActions, openCompare } from './measurements.js';
import { customerActions } from './customers.js';
import { icon } from '../utils/icons.js';
import { esc, money, fmtDate, initials, waLink } from '../utils/format.js';
import { customerFinance, orderFinance, invoiceFinance } from '../services/financial.js';
import { measurementsForCustomer } from '../services/measurement.js';
import { trackRecentCustomer } from '../services/customer.js';
import { orderSummaryText, isOverdue } from '../services/order.js';
import { methodLabel } from '../services/seed.js';
import { PAYMENT_TYPES } from '../services/payment.js';
import { t } from '../i18n/i18n.js';

let tab = 'overview';
let lastId = null;

export async function render(el, { params, refresh }) {
  const c = db.getById('customers', params.id);
  if (!c) { el.innerHTML = emptyState({ iconName: 'user', title: t('Customer not found'), text: t('This customer may have been deleted.'), action: `<a class="btn btn-primary" href="#/customers">${t('Back to Customers')}</a>` }); return; }
  if (lastId !== c.id) { tab = 'overview'; lastId = c.id; trackRecentCustomer(c.id); }

  const fin = customerFinance(c.id);
  const orders = db.getAll('orders').filter((o) => o.customerId === c.id).sort((a, b) => b.orderDate.localeCompare(a.orderDate) || b.createdAt.localeCompare(a.createdAt));
  const invoices = db.getAll('invoices').filter((i) => i.customerId === c.id).sort((a, b) => b.date.localeCompare(a.date));
  const payments = db.getAll('payments').filter((p) => p.customerId === c.id).sort((a, b) => b.date.localeCompare(a.date));
  const measures = measurementsForCustomer(c.id);
  const wa = waLink(c.whatsapp || c.phone, t('Hello {name}, ', { name: c.name }));

  const tabs = [
    ['overview', t('Overview'), null], ['measurements', t('Measurements'), measures.length], ['orders', t('Orders'), orders.length],
    ['invoices', t('Invoices'), invoices.length], ['payments', t('Payments'), payments.length],
  ];

  const ordersList = (list) => `<div class="card"><div class="list">${list.map((o) => {
    const f = orderFinance(o);
    return `<a class="list-item" href="#/orders/${o.id}"><div class="list-main"><div class="list-title">${esc(o.number)} ${isOverdue(o) ? badge(t('Overdue'), 'danger') : ''}</div><div class="list-sub">${fmtDate(o.orderDate)} · ${esc(orderSummaryText(o))}</div></div>
      <div class="list-end"><span class="strong">${money(o.total)}</span>${orderStatusBadge(o.status)}${f.balance > 0 ? `<span class="cell-sub text-danger">${t('{amount} due', { amount: money(f.balance) })}</span>` : ''}</div></a>`;
  }).join('')}</div></div>`;
  const ordersHTML = orders.length ? ordersList(orders) : emptyState({ iconName: 'clipboard-list', title: t('No orders yet'), action: `<a class="btn btn-primary" href="#/orders/new?customer=${c.id}">${icon('plus', 18)}<span>${t('New Order')}</span></a>` });

  const invoicesHTML = invoices.length ? `<div class="card"><div class="list">${invoices.map((i) => {
    const f = invoiceFinance(i);
    return `<a class="list-item" href="#/invoices/${i.id}"><div class="list-main"><div class="list-title">${esc(i.number)}</div><div class="list-sub">${fmtDate(i.date)} · ${esc(db.getById('orders', i.orderId)?.number || '')}</div></div>
      <div class="list-end"><span class="strong">${money(i.total)}</span>${invoiceBadge(i)}${f.balance > 0 ? `<span class="cell-sub text-danger">${t('{amount} due', { amount: money(f.balance) })}</span>` : ''}</div></a>`;
  }).join('')}</div></div>` : emptyState({ iconName: 'file-text', title: t('No invoices yet'), text: t('Invoices are generated from orders.') });

  const paymentsHTML = payments.length ? `<div class="card"><div class="list">${payments.map((p) => `<a class="list-item" href="#/payments?view=${p.id}"><div class="list-main"><div class="list-title">${esc(p.number)}</div><div class="list-sub">${fmtDate(p.date)} · ${esc(methodLabel(p.method))} · ${esc(t(PAYMENT_TYPES[p.type]) || '')}</div></div><div class="list-end"><span class="strong text-success">${money(p.amount)}</span><span class="cell-sub">${esc(db.getById('invoices', p.invoiceId)?.number || '')}</span></div></a>`).join('')}</div></div>`
    : emptyState({ iconName: 'wallet', title: t('No payments yet') });

  const measuresHTML = measures.length
    ? `<div class="row-between mb-2"><p class="muted sm">${t('Tick records to compare them.')}</p><div class="row"><button class="btn btn-sm btn-secondary" data-action="compare">${icon('git-compare', 16)}<span>${t('Compare')}</span></button><button class="btn btn-sm btn-primary" data-action="new-m">${icon('plus', 16)}<span>${t('New Measurement')}</span></button></div></div>${measures.map((m) => measurementCard(m, { selectable: measures.length > 1 })).join('')}`
    : emptyState({ iconName: 'ruler', title: t('No measurements yet'), text: t('Record this customer\'s body measurements.'), action: `<button class="btn btn-primary" data-action="new-m">${icon('plus', 18)}<span>${t('New Measurement')}</span></button>` });

  const overviewHTML = `<div class="grid-2col">
    <div class="card card-pad"><h2 class="card-title mb-4">${t('Customer Information')}</h2>
      <dl class="kv">
        <dt>${t('Customer ID')}</dt><dd>${esc(c.code)}</dd>
        <dt>${t('Phone')}</dt><dd>${c.phone ? `<a href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : '—'}</dd>
        <dt>${t('WhatsApp')}</dt><dd>${esc(c.whatsapp || c.phone || '—')}</dd>
        <dt>${t('Email')}</dt><dd>${c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : '—'}</dd>
        <dt>${t('Address')}</dt><dd style="white-space:pre-line">${esc(c.address || '—')}</dd>
        <dt>${t('Gender')}</dt><dd>${esc(c.gender ? t(c.gender[0].toUpperCase() + c.gender.slice(1)) : '—')}</dd>
        <dt>${t('Preferred Style')}</dt><dd>${esc(c.preferredStyle || '—')}</dd>
        <dt>${t('Customer Since')}</dt><dd>${fmtDate(c.createdAt)}</dd>
        <dt>${t('Last Updated')}</dt><dd>${fmtDate(c.updatedAt)}</dd>
      </dl></div>
    <div class="card card-pad"><h2 class="card-title mb-4">${t('Customer Notes')}</h2>
      ${c.notes ? `<p style="white-space:pre-line">${esc(c.notes)}</p>` : `<p class="muted">${t('No notes.')}</p>`}
      <h2 class="card-title mt-6 mb-2">${t('Latest Measurement')}</h2>
      ${measures[0] ? measurementCard(measures[0]).replace('class="card measure-card"', 'class="measure-card" style="padding:0"') : `<p class="muted">${t('None recorded.')}</p>`}
    </div></div>
    ${orders.length ? `<h2 class="section-title">${t('Recent Orders')}</h2>${ordersList(orders.slice(0, 5))}` : ''}`;

  el.innerHTML = `
    <div class="page-header">
      <div class="profile-head">
        <a href="#/customers" class="icon-btn back-btn" aria-label="${t('Back to customers')}">${icon('arrow-left', 20)}</a>
        <div class="avatar lg">${esc(initials(c.name))}</div>
        <div style="min-width:0"><h1>${esc(c.name)} ${c.status === 'archived' ? badge(t('Archived'), 'muted') : ''}</h1>
          <div class="profile-meta"><span>${icon('tag', 14)}${esc(c.code)}</span>${c.phone ? `<span>${icon('phone', 14)}${esc(c.phone)}</span>` : ''}${c.email ? `<span>${icon('mail', 14)}${esc(c.email)}</span>` : ''}</div></div>
      </div>
      <div class="page-actions">
        ${wa ? `<a class="btn btn-whatsapp" href="${esc(wa)}" target="_blank" rel="noopener">${icon('message-circle', 18)}<span>${t('WhatsApp')}</span></a>` : ''}
        <button class="btn btn-secondary" data-action="edit">${icon('pencil', 18)}<span>${t('Edit')}</span></button>
        <a class="btn btn-primary" href="#/orders/new?customer=${c.id}">${icon('plus', 18)}<span>${t('New Order')}</span></a>
        <button class="btn btn-secondary btn-icon-only" data-action="more" aria-label="${t('More actions')}">${icon('ellipsis', 18)}</button>
      </div>
    </div>
    ${c.status === 'archived' ? `<div class="callout callout-warning mb-4">${icon('archive', 18)}<p>${t('This customer is archived. Their history is kept. Use More → Restore to make them active again.')}</p></div>` : ''}
    <div class="mini-stats mb-4">
      <div class="mini-stat"><span>${t('Total Orders')}</span><strong>${fin.orderCount}</strong></div>
      <div class="mini-stat"><span>${t('Total Spending (paid)')}</span><strong class="text-success">${money(fin.totalPaid)}</strong></div>
      <div class="mini-stat"><span>${t('Outstanding Balance')}</span><strong class="${fin.outstanding > 0 ? 'text-danger' : ''}">${money(fin.outstanding)}</strong></div>
      <div class="mini-stat"><span>${t('Order Value')}</span><strong>${money(fin.orderValue)}</strong></div>
    </div>
    ${fin.outstanding > 0 ? `<div class="row mb-4"><button class="btn btn-soft btn-sm" data-action="pay">${icon('wallet', 16)}<span>${t('Record payment')}</span></button></div>` : ''}
    <div class="tabs" role="tablist">${tabs.map(([k, l, n]) => `<button class="tab ${tab === k ? 'active' : ''}" data-tab="${k}" role="tab" aria-selected="${tab === k}">${l}${n !== null ? ` <span class="count">${n}</span>` : ''}</button>`).join('')}</div>
    <div id="tab-body">${{ overview: overviewHTML, measurements: measuresHTML, orders: ordersHTML, invoices: invoicesHTML, payments: paymentsHTML }[tab]}</div>`;

  bindMeasurementActions(el);
  el.addEventListener('click', (e) => {
    const tb = e.target.closest('[data-tab]');
    if (tb) { tab = tb.dataset.tab; refresh(); return; }
    const a = e.target.closest('[data-action]');
    if (!a) return;
    const act = a.dataset.action;
    if (act === 'edit') openCustomerForm(c.id);
    if (act === 'more') customerActions(c);
    if (act === 'new-m') openMeasurementForm({ customerId: c.id });
    if (act === 'pay') {
      const o = orders.find((x) => orderFinance(x).balance > 0);
      openPaymentForm({ orderId: o?.id || '' });
    }
    if (act === 'compare') openCompare([...el.querySelectorAll('[data-compare]:checked')].map((x) => x.dataset.compare));
  });
}
