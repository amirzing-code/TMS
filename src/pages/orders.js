import * as db from '../services/storage.js';
import { pageHeader, emptyState, paginate, moreButton, confirmDialog, toast, handleError, actionSheet, openModal, options } from '../components/ui.js';
import { openPaymentForm } from '../components/forms.js';
import { orderStatusBadge, payBadge, dueBadge, PAY_STATUS } from '../components/badges.js';
import { printDoc, exportPdf } from '../components/print.js';
import { orderSlipDoc } from '../services/documents.js';
import { icon } from '../utils/icons.js';
import { esc, money, fmtDate, initials } from '../utils/format.js';
import { debounce } from '../utils/dom.js';
import { searchOrders, setStatus, cancelOrder, deleteOrder, duplicateOrder, isOverdue, orderSummaryText, ACTIVE_STATUSES, IN_PRODUCTION, orderDeleteBlockers } from '../services/order.js';
import { orderFinance } from '../services/financial.js';
import { createInvoiceFromOrder } from '../services/invoice.js';
import { ORDER_STATUSES, statusLabel } from '../services/seed.js';
import { exportCSV } from '../services/import-export.js';

const custName = (o) => db.getById('customers', o.customerId)?.name || o.customerSnapshot?.name || 'Unknown';

// ---------------- Shared order actions ----------------

/** Dialog to change production status with an optional note. */
export function changeStatusDialog(o, preset = '') {
  openModal({
    title: `Update status · ${esc(o.number)}`, size: 'sm',
    body: `<form id="st-form" class="form">
      <div class="field"><label class="label" for="st-sel">New status</label><select id="st-sel" name="status">${options(ORDER_STATUSES.filter((s) => s.key !== 'cancelled').map((s) => ({ value: s.key, label: s.label })), preset || o.status)}</select></div>
      <div class="field"><label class="label" for="st-note">Notes (optional)</label><textarea id="st-note" name="notes" rows="2" placeholder="e.g. Fitting done, sleeves to shorten 1 inch"></textarea></div>
      <p class="hint">${icon('info', 14)} Marking as Collected records today as the collection date.</p>
    </form>`,
    footer: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" type="submit" form="st-form">Update Status</button>`,
    onMount(el, close) {
      el.querySelector('form').onsubmit = (e) => {
        e.preventDefault();
        try {
          const s = el.querySelector('[name=status]').value;
          setStatus(o.id, s, el.querySelector('[name=notes]').value);
          toast(`${o.number} → ${statusLabel(s)}`);
          close();
        } catch (err) { handleError(err); }
      };
    },
  });
}

export async function cancelOrderFlow(o) {
  const f = orderFinance(o);
  const reason = await new Promise((resolve) => {
    let result = null;
    openModal({
      title: `Cancel order ${esc(o.number)}?`, size: 'sm',
      body: `<form id="cx-form" class="form"><p class="muted">The order is kept for your records but excluded from revenue. Unpaid invoices for this order are cancelled too.</p>
        ${f.paid > 0 ? `<div class="callout callout-warning">${icon('triangle-alert', 18)}<p>${money(f.paid)} has been paid on this order. Payments are kept; arrange any refund separately.</p></div>` : ''}
        <div class="field"><label class="label" for="cx-r">Reason (optional)</label><textarea id="cx-r" rows="2"></textarea></div></form>`,
      footer: `<button class="btn btn-ghost" data-close>Keep order</button><button class="btn btn-danger" type="submit" form="cx-form">Cancel Order</button>`,
      onMount(el, close) { el.querySelector('form').onsubmit = (e) => { e.preventDefault(); result = el.querySelector('#cx-r').value || 'Order cancelled'; close(); }; },
      onClose: () => resolve(result),
    });
  });
  if (reason === null) return;
  try { cancelOrder(o.id, reason); toast('Order cancelled'); } catch (e) { handleError(e); }
}

export async function deleteOrderFlow(o, after) {
  const b = orderDeleteBlockers(o.id);
  if (b.payments) { handleError(new Error('This order has payments recorded. Cancel the order instead (or delete its payments first) so your financial history stays correct.')); return; }
  const ok = await confirmDialog({ title: 'Delete order?', message: `Permanently delete ${o.number}${b.invoices ? ` and its ${b.invoices} unpaid invoice(s)` : ''}? This cannot be undone. Consider cancelling instead.`, confirmText: 'Delete', tone: 'danger' });
  if (!ok) return;
  try { deleteOrder(o.id); toast('Order deleted'); after && after(); } catch (e) { handleError(e); }
}

export function orderActions(o, { onDetail = false } = {}) {
  const f = orderFinance(o);
  const cancelled = o.status === 'cancelled';
  return actionSheet(`${o.number} · ${custName(o)}`, [
    ...(onDetail ? [] : [{ label: 'View details', icon: 'eye', onClick: () => (location.hash = `#/orders/${o.id}`) }]),
    ...(!cancelled ? [{ label: 'Update status', icon: 'refresh-cw', onClick: () => changeStatusDialog(o) }] : []),
    ...(!cancelled && o.status !== 'collected' && o.status !== 'ready' ? [{ label: 'Mark Ready for Collection', icon: 'package-check', onClick: () => { setStatus(o.id, 'ready'); toast(`${o.number} is ready for collection`); } }] : []),
    ...(o.status === 'ready' ? [{ label: 'Mark Collected', icon: 'circle-check', onClick: () => { setStatus(o.id, 'collected'); toast(`${o.number} collected`); } }] : []),
    ...(!cancelled && f.balance > 0 ? [{ label: 'Record payment', icon: 'wallet', onClick: () => openPaymentForm({ orderId: o.id }) }] : []),
    ...(!cancelled && !f.invoiced ? [{ label: 'Generate invoice', icon: 'file-text', onClick: () => { try { const inv = createInvoiceFromOrder(o.id); toast(`Invoice ${inv.number} created`); location.hash = `#/invoices/${inv.id}`; } catch (e) { handleError(e); } } }] : []),
    { label: 'Edit order', icon: 'pencil', onClick: () => (location.hash = `#/orders/${o.id}/edit`) },
    { label: 'Print order slip', icon: 'printer', onClick: () => printDoc(orderSlipDoc(o.id)) },
    { label: 'Order slip PDF', icon: 'file-down', onClick: () => exportPdf(orderSlipDoc(o.id)) },
    { label: 'Duplicate order', icon: 'copy', onClick: () => { try { const n = duplicateOrder(o.id); toast(`Created ${n.number}`); location.hash = `#/orders/${n.id}/edit`; } catch (e) { handleError(e); } } },
    ...(!cancelled ? [{ label: 'Cancel order', icon: 'circle-x', tone: 'danger', onClick: () => cancelOrderFlow(o) }] : []),
    { label: 'Delete order', icon: 'trash-2', tone: 'danger', onClick: () => deleteOrderFlow(o, onDetail ? () => (location.hash = '#/orders') : null) },
  ]);
}

// ---------------- List page ----------------

const state = { q: '', status: 'all', pay: '', sort: 'latest', shown: 50 };

const FILTERS = [
  { key: 'all', label: 'All', test: () => true },
  { key: 'active', label: 'Active', test: (o) => ACTIVE_STATUSES.includes(o.status) },
  { key: 'pending', label: 'Pending', test: (o) => o.status === 'pending' },
  { key: 'production', label: 'In Production', test: (o) => IN_PRODUCTION.includes(o.status) },
  { key: 'ready', label: 'Ready', test: (o) => o.status === 'ready' },
  { key: 'overdue', label: 'Overdue', test: (o) => isOverdue(o) },
  { key: 'collected', label: 'Collected', test: (o) => o.status === 'collected' },
  { key: 'cancelled', label: 'Cancelled', test: (o) => o.status === 'cancelled' },
];

function list() {
  const f = FILTERS.find((x) => x.key === state.status) || FILTERS[0];
  const rows = searchOrders(state.q).filter((o) => f.test(o) && (!state.pay || orderFinance(o).paymentStatus === state.pay));
  const sorters = {
    latest: (a, b) => b.orderDate.localeCompare(a.orderDate) || b.number.localeCompare(a.number),
    oldest: (a, b) => a.orderDate.localeCompare(b.orderDate) || a.number.localeCompare(b.number),
    due: (a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'),
    total: (a, b) => b.total - a.total,
    customer: (a, b) => custName(a).localeCompare(custName(b)),
  };
  return [...rows].sort(sorters[state.sort]);
}

function body() {
  const all = list();
  const { items, more, total } = paginate(all, state.shown);
  if (!total) {
    return emptyState(db.getAll('orders').length
      ? { iconName: 'search', title: 'No matching orders', text: 'Try changing the filters or search.' }
      : { iconName: 'clipboard-list', title: 'No orders yet', text: 'Create an order with one or more clothing items.', action: `<a class="btn btn-primary" href="#/orders/new">${icon('plus', 18)}<span>New Order</span></a>` });
  }
  return `<p class="muted sm mb-2">${total} order${total === 1 ? '' : 's'}</p>
    <div class="card d-only"><div class="table-wrap"><table class="table">
      <thead><tr><th>Order</th><th>Customer</th><th>Items</th><th>Order Date</th><th>Due</th><th class="r">Total</th><th>Payment</th><th>Status</th><th></th></tr></thead>
      <tbody>${items.map((o) => `<tr class="clickable ${isOverdue(o) ? 'row-danger' : ''}" data-id="${o.id}">
        <td class="cell-title nowrap">${esc(o.number)}</td>
        <td>${esc(custName(o))}</td>
        <td><div class="truncate" style="max-width:200px">${esc(orderSummaryText(o))}</div></td>
        <td class="nowrap">${fmtDate(o.orderDate)}</td>
        <td class="nowrap">${fmtDate(o.dueDate)}<div>${dueBadge(o)}</div></td>
        <td class="r strong nowrap">${money(o.total)}</td>
        <td>${payBadge(o)}</td>
        <td>${orderStatusBadge(o.status)}</td>
        <td class="cell-actions"><button class="icon-btn sm" data-more="${o.id}" aria-label="Actions for ${esc(o.number)}">${icon('ellipsis', 18)}</button></td>
      </tr>`).join('')}</tbody></table></div></div>
    <div class="m-only m-list">${items.map((o) => {
      const f = orderFinance(o);
      return `<div class="m-card ${isOverdue(o) ? 'danger' : ''}" data-id="${o.id}" role="link" tabindex="0">
        <div class="m-card-top">
          <div style="min-width:0"><div class="m-card-title">${esc(o.number)} · ${esc(custName(o))}</div><div class="m-card-sub truncate">${esc(orderSummaryText(o))}</div></div>
          <button class="icon-btn sm" data-more="${o.id}" aria-label="Actions for ${esc(o.number)}">${icon('ellipsis', 18)}</button>
        </div>
        <div class="m-card-meta">${orderStatusBadge(o.status)}${dueBadge(o)}<span class="grow"></span><span class="m-card-amount">${money(o.total)}</span></div>
        <div class="m-card-meta" style="margin-top:6px"><span>${icon('calendar', 14)} Due ${fmtDate(o.dueDate)}</span>${f.balance > 0 ? `<span class="text-danger strong">${money(f.balance)} due</span>` : payBadge(o)}</div>
      </div>`;
    }).join('')}</div>
    ${moreButton(more)}`;
}

export async function render(el, { query, setQuery, refresh }) {
  if (query.status) state.status = query.status;
  if (query.q !== undefined) state.q = query.q;
  const all = db.getAll('orders');
  el.innerHTML = `
    ${pageHeader({
      title: 'Orders', subtitle: 'All tailoring orders, due dates and payment status',
      actions: `<button class="btn btn-secondary" data-action="export">${icon('file-spreadsheet', 18)}<span>Export CSV</span></button>
                <a class="btn btn-primary" href="#/orders/new">${icon('plus', 18)}<span>New Order</span></a>`,
    })}
    <div class="chips" role="tablist" aria-label="Order status filter">${FILTERS.map((f) => `<button class="chip ${state.status === f.key ? 'active' : ''}" data-filter="${f.key}" role="tab" aria-selected="${state.status === f.key}">${f.label} <span class="count">${all.filter(f.test).length}</span></button>`).join('')}</div>
    <div class="toolbar">
      <div class="search-box">${icon('search', 18)}<input type="search" id="o-q" placeholder="Search order no., customer, phone or item" value="${esc(state.q)}" aria-label="Search orders"></div>
      <select id="o-pay" aria-label="Payment status">${options([{ value: '', label: 'All payments' }, ...['unpaid', 'partial', 'paid'].map((k) => ({ value: k, label: PAY_STATUS[k].label }))], state.pay)}</select>
      <select id="o-sort" aria-label="Sort orders">${options([{ value: 'latest', label: 'Sort: Latest' }, { value: 'oldest', label: 'Sort: Oldest' }, { value: 'due', label: 'Sort: Due date' }, { value: 'total', label: 'Sort: Total' }, { value: 'customer', label: 'Sort: Customer' }], state.sort)}</select>
    </div>
    <div id="o-body">${body()}</div>`;

  const bodyEl = el.querySelector('#o-body');
  const rerender = () => { bodyEl.innerHTML = body(); };
  el.querySelector('#o-q').addEventListener('input', debounce((e) => { state.q = e.target.value; state.shown = 50; setQuery({ q: state.q }); rerender(); }, 150));
  el.querySelector('#o-pay').addEventListener('change', (e) => { state.pay = e.target.value; rerender(); });
  el.querySelector('#o-sort').addEventListener('change', (e) => { state.sort = e.target.value; rerender(); });
  el.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-filter]');
    if (chip) { state.status = chip.dataset.filter; state.shown = 50; setQuery({ status: state.status === 'all' ? '' : state.status }); refresh(); return; }
    const a = e.target.closest('[data-action]');
    if (a?.dataset.action === 'export') { const n = exportCSV('orders', list()); toast(`Exported ${n} orders`); return; }
    if (a?.dataset.action === 'more') { state.shown += 50; rerender(); return; }
    const more = e.target.closest('[data-more]');
    if (more) { e.stopPropagation(); orderActions(db.getById('orders', more.dataset.more)); return; }
    const row = e.target.closest('[data-id]');
    if (row) location.hash = `#/orders/${row.dataset.id}`;
  });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('.m-card[data-id]')) location.hash = `#/orders/${e.target.dataset.id}`; });
}

export { initials };
