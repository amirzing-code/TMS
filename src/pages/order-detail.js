import * as db from '../services/storage.js';
import { emptyState, badge, toast, handleError, openModal, confirmDialog, options } from '../components/ui.js';
import { openPaymentForm, field } from '../components/forms.js';
import { orderStatusBadge, payBadge, dueBadge, invoiceBadge } from '../components/badges.js';
import { orderActions, changeStatusDialog } from './orders.js';
import { viewMeasurement } from './measurements.js';
import { printDoc } from '../components/print.js';
import { orderSlipDoc } from '../services/documents.js';
import { icon } from '../utils/icons.js';
import { esc, money, fmtDate, fmtDateTime, initials, waLink } from '../utils/format.js';
import { today } from '../utils/date.js';
import { setStatus, setItemStatus, addFitting, addAlteration, toggleSubItem, removeSubItem, isOverdue } from '../services/order.js';
import { orderFinance, invoicesForOrder, paymentsForOrder, itemUnitPrice, itemTotal, invoiceFinance } from '../services/financial.js';
import { createInvoiceFromOrder, refreshInvoiceFromOrder } from '../services/invoice.js';
import { ORDER_STATUSES, PRODUCTION_COLUMNS, statusLabel, methodLabel } from '../services/seed.js';
import { PAYMENT_TYPES } from '../services/payment.js';
import { t, td } from '../i18n/i18n.js';

const FLOW = ['pending', 'confirmed', 'cutting', 'sewing', 'fitting', 'alteration', 'ready', 'collected'];

function nextStatus(s) {
  const i = FLOW.indexOf(s);
  if (i < 0 || i >= FLOW.length - 1) return null;
  // Fitting/alteration are optional: from sewing suggest fitting, from fitting suggest ready
  if (s === 'sewing') return 'fitting';
  if (s === 'fitting' || s === 'alteration') return 'ready';
  return FLOW[i + 1];
}

export async function render(el, { params }) {
  const o = db.getById('orders', params.id);
  if (!o) { el.innerHTML = emptyState({ iconName: 'clipboard-list', title: t('Order not found'), text: t('It may have been deleted.'), action: `<a class="btn btn-primary" href="#/orders">${t('Back to Orders')}</a>` }); return; }
  const c = db.getById('customers', o.customerId);
  const fin = orderFinance(o);
  const invs = invoicesForOrder(o.id);
  const pays = paymentsForOrder(o.id).sort((a, b) => b.date.localeCompare(a.date));
  const cancelled = o.status === 'cancelled';
  const next = !cancelled ? nextStatus(o.status) : null;
  const flowIdx = FLOW.indexOf(o.status);
  const activeInv = invs.find((i) => i.state !== 'cancelled');
  const invMismatch = activeInv && Math.abs(activeInv.total - (o.total + (activeInv.taxAmount || 0))) > 0.009 && activeInv.state !== 'cancelled';
  const phone = c?.whatsapp || c?.phone;
  const shop = td(db.getSettings().business.name);
  const waReady = waLink(phone, fin.balance > 0
    ? t('Hello {name}, your order {number} at {shop} is ready for collection. Balance due: {amount}. Thank you!', { name: c?.name || '', number: o.number, shop, amount: money(fin.balance) })
    : t('Hello {name}, your order {number} at {shop} is ready for collection. Thank you!', { name: c?.name || '', number: o.number, shop }));
  const waUpdate = waLink(phone, t('Hello {name}, an update on your order {number} at {shop}: status is now "{status}".', { name: c?.name || '', number: o.number, shop, status: statusLabel(o.status) }));

  el.innerHTML = `
    <div class="page-header">
      <div class="page-heading">
        <a href="#/orders" class="icon-btn back-btn" aria-label="${t('Back to orders')}">${icon('arrow-left', 20)}</a>
        <div><h1>${esc(o.number)}</h1>
        <div class="row mt-2">${orderStatusBadge(o.status)}${payBadge(o)}${dueBadge(o)}</div></div>
      </div>
      <div class="page-actions">
        ${next ? `<button class="btn btn-primary" data-action="next">${icon('arrow-right', 18)}<span>${t('Move to {status}', { status: esc(statusLabel(next)) })}</span></button>` : ''}
        ${!cancelled ? `<button class="btn btn-secondary" data-action="status">${icon('refresh-cw', 18)}<span>${t('Status')}</span></button>` : ''}
        ${!cancelled && fin.balance > 0 ? `<button class="btn btn-secondary" data-action="pay">${icon('wallet', 18)}<span>${t('Payment')}</span></button>` : ''}
        <button class="btn btn-secondary btn-icon-only" data-action="print" aria-label="${t('Print order slip')}" title="${t('Print order slip')}">${icon('printer', 18)}</button>
        <button class="btn btn-secondary btn-icon-only" data-action="more" aria-label="${t('More actions')}">${icon('ellipsis', 18)}</button>
      </div>
    </div>

    ${isOverdue(o) ? `<div class="callout callout-danger mb-4">${icon('triangle-alert', 18)}<p>${t('<strong>Overdue.</strong> This order was due on {date}.', { date: fmtDate(o.dueDate) })}</p></div>` : ''}
    ${o.status === 'ready' ? `<div class="callout callout-success mb-4">${icon('package-check', 18)}<div><p><strong>${t('Ready for collection.')}</strong> ${fin.balance > 0 ? t('Collect the balance of {amount}.', { amount: money(fin.balance) }) : t('Fully paid.')}</p>
      <div class="row mt-2"><button class="btn btn-sm btn-success" data-action="collected">${icon('circle-check', 16)}<span>${t('Mark as Collected')}</span></button>${waReady ? `<a class="btn btn-sm btn-whatsapp" href="${esc(waReady)}" target="_blank" rel="noopener">${icon('message-circle', 16)}<span>${t('Notify customer')}</span></a>` : ''}</div></div></div>` : ''}
    ${cancelled ? `<div class="callout callout-danger mb-4">${icon('circle-x', 18)}<p>${t('This order was cancelled. It is excluded from revenue.')}</p></div>` : ''}

    ${!cancelled ? `<div class="card card-pad mb-4"><div class="status-steps" aria-label="${t('Production progress')}">${FLOW.map((s, i) => `<div class="status-step ${i < flowIdx ? 'done' : ''} ${i === flowIdx ? 'done current' : ''}">${esc(s === 'ready' ? t('Ready') : s === 'pending' ? t('Pending') : statusLabel(s))}</div>`).join('')}</div></div>` : ''}

    <div class="detail-layout">
      <div class="detail-main">
        <div class="card">
          <div class="card-header"><h2>${t('Items ({n})', { n: o.items.length })}</h2>${!cancelled ? `<a class="link" href="#/orders/${o.id}/edit">${icon('pencil', 14)} ${t('Edit order')}</a>` : ''}</div>
          <div class="list mt-2">${o.items.map((it) => {
            const m = db.getById('measurements', it.measurementId);
            return `<div class="list-item" style="align-items:flex-start">
              <div class="avatar" style="border-radius:12px">${icon('shirt', 18)}</div>
              <div class="list-main"><div class="list-title" style="white-space:normal">${esc(td(it.name))} × ${it.quantity}</div>
                <div class="cell-sub">${t('{price} each', { price: money(itemUnitPrice(it)) })}${it.customPrice !== null && it.customPrice !== undefined ? ` <span class="badge badge-warning" style="height:18px">${t('custom price')}</span> <s>${money(it.unitPrice)}</s>` : ''}</div>
                ${it.fabric ? `<div class="cell-sub">${t('Fabric: {fabric}', { fabric: esc(it.fabric) })}</div>` : ''}
                ${it.notes ? `<div class="cell-sub">${esc(it.notes)}</div>` : ''}
                ${m ? `<button class="btn btn-ghost btn-sm mt-2" data-view-m="${m.id}" style="padding:0 8px">${icon('ruler', 14)}<span>${esc(td(m.name))} · ${fmtDate(m.date)}</span></button>` : `<div class="cell-sub text-warning">${t('No measurement linked')}</div>`}
              </div>
              <div class="list-end"><strong>${money(itemTotal(it))}</strong>
                ${!cancelled ? `<select class="btn-sm" data-item-status="${it.id}" aria-label="${t('Item production status')}" style="min-height:34px;padding:4px 30px 4px 10px;font-size:12px;width:auto">${options(ORDER_STATUSES.filter((s) => !['cancelled', 'collected'].includes(s.key)).map((s) => ({ value: s.key, label: t(s.label) })), it.status || 'pending')}</select>` : ''}
              </div></div>`;
          }).join('')}</div>
          <div class="card-body" style="border-top:1px solid var(--border)">
            <div class="kv-row"><span>${t('Items subtotal')}</span><strong>${money(o.itemsSubtotal)}</strong></div>
            ${(o.charges || []).map((ch) => `<div class="kv-row"><span>${esc(td(ch.name))}</span><strong>${money(ch.amount)}</strong></div>`).join('')}
            ${o.discountAmount ? `<div class="kv-row"><span>${t('Discount')}${o.discountType === 'percent' ? ` (${o.discountValue}%)` : ''}</span><strong>- ${money(o.discountAmount)}</strong></div>` : ''}
            <div class="kv-row total"><span>${t('Order Total')}</span><strong>${money(o.total)}</strong></div>
          </div>
        </div>

        ${o.fabricInfo || o.instructions || o.notes ? `<div class="card card-pad">
          ${o.fabricInfo ? `<h3 class="card-title">${t('Fabric Information')}</h3><p class="mt-2" style="white-space:pre-line">${esc(o.fabricInfo)}</p>` : ''}
          ${o.instructions ? `<h3 class="card-title ${o.fabricInfo ? 'mt-4' : ''}">${t('Customer Instructions')}</h3><p class="mt-2" style="white-space:pre-line">${esc(o.instructions)}</p>` : ''}
          ${o.notes ? `<h3 class="card-title ${o.fabricInfo || o.instructions ? 'mt-4' : ''}">${t('Order Notes')}</h3><p class="mt-2" style="white-space:pre-line">${esc(o.notes)}</p>` : ''}
        </div>` : ''}

        <div class="grid-2col">
          <div class="card">
            <div class="card-header"><h2>${t('Fittings')}</h2>${!cancelled ? `<button class="btn btn-soft btn-sm" data-action="add-fitting">${icon('plus', 16)}<span>${t('Add')}</span></button>` : ''}</div>
            <div class="card-body">${(o.fittings || []).length ? [...o.fittings].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).map((x) => `<div class="check-item ${x.done ? 'done' : ''}">
              <input type="checkbox" ${x.done ? 'checked' : ''} data-toggle="fittings:${x.id}" aria-label="${t('Fitting done')}">
              <div class="grow ci-text"><strong>${fmtDate(x.date)}${x.time ? ` · ${esc(x.time)}` : ''}</strong>${x.date < today() && !x.done ? ' ' + badge(t('Missed?'), 'warning') : x.date === today() ? ' ' + badge(t('Today'), 'info') : ''}<div class="cell-sub">${esc(x.notes || t('Fitting appointment'))}</div></div>
              <button class="icon-btn sm danger" data-remove="fittings:${x.id}" aria-label="${t('Remove fitting')}">${icon('trash-2', 16)}</button></div>`).join('') : `<p class="muted sm">${t('No fitting appointments.')}</p>`}</div>
          </div>
          <div class="card">
            <div class="card-header"><h2>${t('Alterations')}</h2>${!cancelled ? `<button class="btn btn-soft btn-sm" data-action="add-alteration">${icon('plus', 16)}<span>${t('Add')}</span></button>` : ''}</div>
            <div class="card-body">${(o.alterations || []).length ? o.alterations.map((x) => `<div class="check-item ${x.done ? 'done' : ''}">
              <input type="checkbox" ${x.done ? 'checked' : ''} data-toggle="alterations:${x.id}" aria-label="${t('Alteration done')}">
              <div class="grow ci-text"><div style="white-space:pre-line">${esc(x.instructions)}</div><div class="cell-sub">${fmtDate(x.date)}</div></div>
              <button class="icon-btn sm danger" data-remove="alterations:${x.id}" aria-label="${t('Remove alteration')}">${icon('trash-2', 16)}</button></div>`).join('') : `<p class="muted sm">${t('No alteration instructions.')}</p>`}</div>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h2>${t('Status History')}</h2></div>
          <div class="card-body"><ul class="timeline">${[...(o.statusHistory || [])].reverse().map((h) => `<li><div class="strong">${esc(statusLabel(h.status))}</div><div class="t-when">${fmtDateTime(h.at)}</div>${h.notes ? `<div class="muted">${esc(td(h.notes))}</div>` : ''}</li>`).join('')}</ul></div>
        </div>
      </div>

      <aside class="detail-side">
        <div class="card card-pad">
          <div class="row" style="flex-wrap:nowrap"><div class="avatar">${esc(initials(c?.name || o.customerSnapshot?.name || '?'))}</div>
          <div class="grow" style="min-width:0"><a class="cell-title" href="#/customers/${o.customerId}">${esc(c?.name || o.customerSnapshot?.name || t('Unknown'))}</a><div class="cell-sub">${esc([c?.code, c?.phone].filter(Boolean).join(' · '))}</div></div></div>
          ${phone ? `<div class="row mt-4"><a class="btn btn-whatsapp btn-sm grow" href="${esc(waUpdate)}" target="_blank" rel="noopener">${icon('message-circle', 16)}<span>${t('WhatsApp')}</span></a>${c?.phone ? `<a class="btn btn-secondary btn-sm" href="tel:${esc(c.phone)}">${icon('phone', 16)}<span>${t('Call')}</span></a>` : ''}</div>` : ''}
        </div>

        <div class="card card-pad">
          <h2 class="card-title mb-2">${t('Dates')}</h2>
          <div class="kv-row"><span>${t('Order date')}</span><strong>${fmtDate(o.orderDate)}</strong></div>
          <div class="kv-row"><span>${t('Due date')}</span><strong class="${isOverdue(o) ? 'text-danger' : ''}">${fmtDate(o.dueDate)}</strong></div>
          <div class="kv-row"><span>${t('Collected')}</span><strong>${o.collectionDate ? fmtDate(o.collectionDate) : '—'}</strong></div>
        </div>

        <div class="card card-pad">
          <div class="row-between mb-2"><h2 class="card-title">${t('Payment')}</h2>${payBadge(o)}</div>
          <div class="kv-row"><span>${t('Order total')}</span><strong>${money(o.total)}</strong></div>
          ${fin.invoiced && Math.abs(fin.billed - o.total) > 0.009 ? `<div class="kv-row"><span>${t('Invoiced')}</span><strong>${money(fin.billed)}</strong></div>` : ''}
          ${o.depositAmount ? `<div class="kv-row"><span>${t('Agreed deposit')}</span><strong>${money(o.depositAmount)}</strong></div>` : ''}
          <div class="kv-row"><span>${t('Paid')}</span><strong class="text-success">${money(fin.paid)}</strong></div>
          <div class="kv-row total"><span>${t('Balance')}</span><strong class="${fin.balance > 0 ? 'text-danger' : ''}">${money(fin.balance)}</strong></div>
          ${!cancelled && fin.balance > 0 ? `<button class="btn btn-primary btn-block mt-2" data-action="pay">${icon('wallet', 18)}<span>${t('Record Payment')}</span></button>` : ''}
          ${invMismatch ? `<div class="callout callout-warning mt-4">${icon('triangle-alert', 18)}<div><p>${t('The invoice total differs from the current order total.')}</p><button class="btn btn-sm btn-secondary mt-2" data-action="refresh-inv">${t('Update invoice from order')}</button></div></div>` : ''}

          <h3 class="label mt-4 mb-2">${t('Invoices')}</h3>
          ${invs.length ? invs.map((i) => `<a class="list-item" style="padding:8px 0" href="#/invoices/${i.id}"><div class="list-main"><div class="list-title">${esc(i.number)}</div><div class="list-sub">${fmtDate(i.date)} · ${money(i.total)}</div></div>${invoiceBadge(i)}</a>`).join('')
            : `<p class="muted sm">${t('No invoice yet.')}</p>${!cancelled ? `<button class="btn btn-soft btn-sm mt-2" data-action="invoice">${icon('file-text', 16)}<span>${t('Generate Invoice')}</span></button>` : ''}`}

          <h3 class="label mt-4 mb-2">${t('Payments')}</h3>
          ${pays.length ? pays.map((p) => `<a class="list-item" style="padding:8px 0" href="#/payments?view=${p.id}"><div class="list-main"><div class="list-title">${esc(p.number)}</div><div class="list-sub">${fmtDate(p.date)} · ${esc(methodLabel(p.method))} · ${esc(PAYMENT_TYPES[p.type] ? t(PAYMENT_TYPES[p.type]) : '')}</div></div><strong class="text-success">${money(p.amount)}</strong></a>`).join('') : `<p class="muted sm">${t('No payments yet.')}</p>`}
        </div>
      </aside>
    </div>`;

  el.addEventListener('click', async (e) => {
    const vm = e.target.closest('[data-view-m]');
    if (vm) return viewMeasurement(vm.dataset.viewM);
    const rm = e.target.closest('[data-remove]');
    if (rm) {
      const [list, id] = rm.dataset.remove.split(':');
      if (await confirmDialog({ title: t('Remove entry?'), message: t('This removes the entry from the order.'), confirmText: t('Remove'), tone: 'danger' })) {
        try { removeSubItem(o.id, list, id); } catch (err) { handleError(err); }
      }
      return;
    }
    const a = e.target.closest('[data-action]');
    if (!a) return;
    try {
      switch (a.dataset.action) {
        case 'next': setStatus(o.id, next); toast(`${o.number} → ${statusLabel(next)}`); break;
        case 'status': changeStatusDialog(o); break;
        case 'collected': setStatus(o.id, 'collected'); toast(t('Marked as collected')); break;
        case 'pay': openPaymentForm({ orderId: o.id }); break;
        case 'print': printDoc(orderSlipDoc(o.id)); break;
        case 'more': orderActions(o, { onDetail: true }); break;
        case 'invoice': { const inv = createInvoiceFromOrder(o.id); toast(t('Invoice {number} created', { number: inv.number })); location.hash = `#/invoices/${inv.id}`; break; }
        case 'refresh-inv': {
          if (await confirmDialog({ title: t('Update invoice?'), message: t('Replace the lines of {number} with the current order items and discount?', { number: activeInv.number }), confirmText: t('Update invoice') })) {
            refreshInvoiceFromOrder(activeInv.id); toast(t('Invoice updated from order'));
          }
          break;
        }
        case 'add-fitting': fittingDialog(o); break;
        case 'add-alteration': alterationDialog(o); break;
      }
    } catch (err) { handleError(err); }
  });
  el.addEventListener('change', (e) => {
    const tg = e.target.closest('[data-toggle]');
    if (tg) { const [list, id] = tg.dataset.toggle.split(':'); try { toggleSubItem(o.id, list, id); } catch (err) { handleError(err); } return; }
    const is = e.target.closest('[data-item-status]');
    if (is) { try { setItemStatus(o.id, is.dataset.itemStatus, is.value); toast(t('Item status updated')); } catch (err) { handleError(err); } }
  });
}

function fittingDialog(o) {
  openModal({
    title: t('Add Fitting Appointment'), size: 'sm',
    body: `<form id="fit-form" class="form">${field({ label: t('Date'), name: 'date', type: 'date', value: today(), required: true })}${field({ label: t('Time'), name: 'time', type: 'time' })}${field({ label: t('Notes'), name: 'notes', type: 'textarea', placeholder: t('What to check during fitting') })}
      <label class="check"><input type="checkbox" name="setStatus" ${['sewing', 'cutting', 'confirmed'].includes(o.status) ? 'checked' : ''}><span>${t('Set order status to Fitting')}</span></label></form>`,
    footer: `<button class="btn btn-ghost" data-close>${t('Cancel')}</button><button class="btn btn-primary" type="submit" form="fit-form">${t('Add Fitting')}</button>`,
    onMount(el, close) {
      el.querySelector('form').onsubmit = (e) => {
        e.preventDefault();
        const d = Object.fromEntries(new FormData(e.target));
        if (!d.date) { handleError(new Error(t('Choose a date.'))); return; }
        try {
          db.transaction(() => { addFitting(o.id, d); if (d.setStatus) setStatus(o.id, 'fitting', t('Fitting scheduled {date}', { date: fmtDate(d.date) })); });
          toast(t('Fitting added')); close();
        } catch (err) { handleError(err); }
      };
    },
  });
}

function alterationDialog(o) {
  openModal({
    title: t('Add Alteration Instructions'), size: 'sm',
    body: `<form id="alt-form" class="form">${field({ label: t('Instructions'), name: 'instructions', type: 'textarea', required: true, placeholder: t('e.g. Shorten sleeves by 1 inch, take in waist 0.5 inch') })}${field({ label: t('Date'), name: 'date', type: 'date', value: today() })}
      <label class="check"><input type="checkbox" name="setStatus" ${o.status !== 'alteration' ? 'checked' : ''}><span>${t('Set order status to Alteration')}</span></label></form>`,
    footer: `<button class="btn btn-ghost" data-close>${t('Cancel')}</button><button class="btn btn-primary" type="submit" form="alt-form">${t('Add')}</button>`,
    onMount(el, close) {
      el.querySelector('form').onsubmit = (e) => {
        e.preventDefault();
        const d = Object.fromEntries(new FormData(e.target));
        if (!d.instructions?.trim()) { handleError(new Error(t('Enter the alteration instructions.'))); return; }
        try {
          db.transaction(() => { addAlteration(o.id, d); if (d.setStatus) setStatus(o.id, 'alteration', d.instructions.slice(0, 120)); });
          toast(t('Alteration added')); close();
        } catch (err) { handleError(err); }
      };
    },
  });
}

export { PRODUCTION_COLUMNS, invoiceFinance };
