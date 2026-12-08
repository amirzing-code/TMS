import * as db from '../services/storage.js';
import { pageHeader, emptyState, paginate, moreButton, toast, handleError, openModal, options } from '../components/ui.js';
import { invoiceBadge } from '../components/badges.js';
import { comboHTML, bindCombo } from '../components/combo.js';
import { icon } from '../utils/icons.js';
import { esc, money, fmtDate } from '../utils/format.js';
import { debounce } from '../utils/dom.js';
import { today } from '../utils/date.js';
import { searchInvoices, createInvoiceFromOrder, INVOICE_STATUS } from '../services/invoice.js';
import { invoiceFinance, invoicesForOrder } from '../services/financial.js';
import { exportCSV } from '../services/import-export.js';

const state = { q: '', status: 'all', sort: 'latest', shown: 50 };

const isOverdueInv = (i) => i.state === 'issued' && i.dueDate && i.dueDate < today() && invoiceFinance(i).balance > 0;
const FILTERS = [
  { key: 'all', label: 'All', test: () => true },
  { key: 'draft', label: 'Draft', test: (i) => invoiceFinance(i).status === 'draft' },
  { key: 'issued', label: 'Issued', test: (i) => invoiceFinance(i).status === 'issued' },
  { key: 'partial', label: 'Partially Paid', test: (i) => invoiceFinance(i).status === 'partial' },
  { key: 'paid', label: 'Paid', test: (i) => invoiceFinance(i).status === 'paid' },
  { key: 'overdue', label: 'Overdue', test: isOverdueInv },
  { key: 'cancelled', label: 'Cancelled', test: (i) => i.state === 'cancelled' },
];

export function generateInvoiceDialog() {
  const source = (q) => db.getAll('orders').filter((o) => o.status !== 'cancelled' && !invoicesForOrder(o.id).some((i) => i.state !== 'cancelled'))
    .filter((o) => { const s = q.toLowerCase(); const n = db.getById('customers', o.customerId)?.name || ''; return !s || o.number.toLowerCase().includes(s) || n.toLowerCase().includes(s); })
    .sort((a, b) => b.orderDate.localeCompare(a.orderDate))
    .map((o) => ({ value: o.id, label: `${o.number} — ${db.getById('customers', o.customerId)?.name || ''}`, sub: `${fmtDate(o.orderDate)} · ${money(o.total)}` }));
  const labelFor = (id) => { const o = db.getById('orders', id); return o ? `${o.number} — ${db.getById('customers', o.customerId)?.name || ''}` : ''; };
  openModal({
    title: 'Generate Invoice', size: 'sm',
    body: `<form id="gi-form" class="form">${comboHTML({ name: 'orderId', label: 'Order', placeholder: 'Search un-invoiced orders…', required: true })}
      <div class="field"><label class="label" for="gi-date">Invoice Date</label><input id="gi-date" type="date" name="date" value="${today()}"></div>
      <div class="field"><label class="label" for="gi-state">Status</label><select id="gi-state" name="state">${options([{ value: 'issued', label: 'Issued' }, { value: 'draft', label: 'Draft' }], 'issued')}</select></div>
      <p class="hint">${icon('info', 14)} Items, prices and customer details are copied from the order as a snapshot.</p></form>`,
    footer: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" type="submit" form="gi-form">Generate</button>`,
    onMount(el, close) {
      bindCombo(el, 'orderId', { source, labelFor });
      el.querySelector('form').onsubmit = (e) => {
        e.preventDefault();
        const d = Object.fromEntries(new FormData(e.target));
        if (!d.orderId) { handleError(new Error('Choose an order.')); return; }
        try { const inv = createInvoiceFromOrder(d.orderId, { state: d.state, date: d.date || today() }); toast(`Invoice ${inv.number} created`); close(); location.hash = `#/invoices/${inv.id}`; } catch (err) { handleError(err); }
      };
    },
  });
}

function list() {
  const f = FILTERS.find((x) => x.key === state.status) || FILTERS[0];
  const rows = searchInvoices(state.q).filter(f.test);
  const sorters = {
    latest: (a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number),
    due: (a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'),
    balance: (a, b) => invoiceFinance(b).balance - invoiceFinance(a).balance,
  };
  return [...rows].sort(sorters[state.sort]);
}

function body() {
  const { items, more, total } = paginate(list(), state.shown);
  if (!total) return emptyState(db.getAll('invoices').length ? { iconName: 'search', title: 'No matching invoices' } : { iconName: 'file-text', title: 'No invoices yet', text: 'Generate an invoice from an order. Invoices keep a snapshot of prices and customer details.', action: `<button class="btn btn-primary" data-action="new">${icon('plus', 18)}<span>Generate Invoice</span></button>` });
  return `<p class="muted sm mb-2">${total} invoice${total === 1 ? '' : 's'}</p>
    <div class="card d-only"><div class="table-wrap"><table class="table">
      <thead><tr><th>Invoice</th><th>Customer</th><th>Order</th><th>Date</th><th>Due</th><th class="r">Total</th><th class="r">Paid</th><th class="r">Balance</th><th>Status</th></tr></thead>
      <tbody>${items.map((i) => { const f = invoiceFinance(i); return `<tr class="clickable ${isOverdueInv(i) ? 'row-danger' : ''}" data-id="${i.id}">
        <td class="cell-title nowrap">${esc(i.number)}</td><td>${esc(i.customerSnapshot?.name || '')}</td><td class="nowrap">${esc(db.getById('orders', i.orderId)?.number || '—')}</td>
        <td class="nowrap">${fmtDate(i.date)}</td><td class="nowrap ${isOverdueInv(i) ? 'text-danger strong' : ''}">${fmtDate(i.dueDate)}</td>
        <td class="r nowrap">${money(i.total)}</td><td class="r nowrap">${money(f.paid)}</td><td class="r nowrap strong ${f.balance > 0 ? 'text-danger' : ''}">${money(f.balance)}</td><td>${invoiceBadge(i)}</td></tr>`; }).join('')}</tbody></table></div></div>
    <div class="m-only m-list">${items.map((i) => { const f = invoiceFinance(i); return `<a class="m-card ${isOverdueInv(i) ? 'danger' : ''}" href="#/invoices/${i.id}">
        <div class="m-card-top"><div style="min-width:0"><div class="m-card-title">${esc(i.number)}</div><div class="m-card-sub">${esc(i.customerSnapshot?.name || '')} · ${fmtDate(i.date)}</div></div><span class="m-card-amount">${money(i.total)}</span></div>
        <div class="m-card-meta">${invoiceBadge(i)}${f.balance > 0 ? `<span class="text-danger strong">${money(f.balance)} due</span>` : ''}<span>Due ${fmtDate(i.dueDate)}</span></div></a>`; }).join('')}</div>
    ${moreButton(more)}`;
}

export async function render(el, { refresh }) {
  const all = db.getAll('invoices');
  el.innerHTML = `
    ${pageHeader({ title: 'Invoices', subtitle: 'Billing documents with price and customer snapshots', actions: `<button class="btn btn-secondary" data-action="export">${icon('file-spreadsheet', 18)}<span>Export CSV</span></button><button class="btn btn-primary" data-action="new">${icon('plus', 18)}<span>Generate Invoice</span></button>` })}
    <div class="chips">${FILTERS.map((f) => `<button class="chip ${state.status === f.key ? 'active' : ''}" data-filter="${f.key}">${f.label} <span class="count">${all.filter(f.test).length}</span></button>`).join('')}</div>
    <div class="toolbar">
      <div class="search-box">${icon('search', 18)}<input type="search" id="i-q" placeholder="Search invoice no., customer or order" value="${esc(state.q)}" aria-label="Search invoices"></div>
      <select id="i-sort" aria-label="Sort">${options([{ value: 'latest', label: 'Sort: Latest' }, { value: 'due', label: 'Sort: Due date' }, { value: 'balance', label: 'Sort: Balance' }], state.sort)}</select>
    </div>
    <div id="i-body">${body()}</div>`;
  const b = el.querySelector('#i-body');
  el.querySelector('#i-q').addEventListener('input', debounce((e) => { state.q = e.target.value; state.shown = 50; b.innerHTML = body(); }, 150));
  el.querySelector('#i-sort').addEventListener('change', (e) => { state.sort = e.target.value; b.innerHTML = body(); });
  el.addEventListener('click', (e) => {
    const f = e.target.closest('[data-filter]');
    if (f) { state.status = f.dataset.filter; state.shown = 50; refresh(); return; }
    const a = e.target.closest('[data-action]');
    if (a?.dataset.action === 'new') return generateInvoiceDialog();
    if (a?.dataset.action === 'export') { const n = exportCSV('invoices', list()); toast(`Exported ${n} invoices`); return; }
    if (a?.dataset.action === 'more') { state.shown += 50; b.innerHTML = body(); return; }
    const row = e.target.closest('tr[data-id]');
    if (row) location.hash = `#/invoices/${row.dataset.id}`;
  });
}

export { INVOICE_STATUS };
