import * as db from '../services/storage.js';
import { pageHeader, emptyState, badge, paginate, moreButton, confirmDialog, toast, handleError, actionSheet } from '../components/ui.js';
import { openCustomerForm } from '../components/forms.js';
import { icon } from '../utils/icons.js';
import { esc, money, fmtDate, initials, waLink } from '../utils/format.js';
import { debounce } from '../utils/dom.js';
import { searchCustomers, deleteCustomer, customerLinks } from '../services/customer.js';
import { customerFinance } from '../services/financial.js';
import { exportCSV } from '../services/import-export.js';
import { t } from '../i18n/i18n.js';

const state = { q: '', status: 'active', sort: 'name', shown: 50 };

function list() {
  let rows = searchCustomers(state.q, { includeArchived: state.status !== 'active' });
  if (state.status === 'archived') rows = rows.filter((c) => c.status === 'archived');
  const sorters = {
    name: (a, b) => a.name.localeCompare(b.name),
    latest: (a, b) => b.createdAt.localeCompare(a.createdAt),
    oldest: (a, b) => a.createdAt.localeCompare(b.createdAt),
    outstanding: (a, b) => customerFinance(b.id).outstanding - customerFinance(a.id).outstanding,
  };
  return [...rows].sort(sorters[state.sort]);
}

export async function customerActions(c) {
  const archived = c.status === 'archived';
  return actionSheet(c.name, [
    { label: t('View profile'), icon: 'eye', onClick: () => (location.hash = `#/customers/${c.id}`) },
    { label: t('New order for this customer'), icon: 'plus', onClick: () => (location.hash = `#/orders/new?customer=${c.id}`) },
    { label: t('Edit customer'), icon: 'pencil', onClick: () => openCustomerForm(c.id) },
    ...(c.whatsapp || c.phone ? [{ label: t('WhatsApp'), icon: 'message-circle', onClick: () => window.open(waLink(c.whatsapp || c.phone), '_blank', 'noopener') }] : []),
    archived
      ? { label: t('Restore customer'), icon: 'archive-restore', onClick: () => { db.restore('customers', c.id); toast(t('Customer restored')); } }
      : { label: t('Archive customer'), icon: 'archive', onClick: () => archiveCustomer(c) },
    { label: t('Delete customer'), icon: 'trash-2', tone: 'danger', onClick: () => removeCustomer(c) },
  ]);
}

export async function archiveCustomer(c) {
  const ok = await confirmDialog({ title: t('Archive customer?'), message: t('{name} will be hidden from customer lists and pickers. All orders, invoices and payments are kept. You can restore the customer at any time.', { name: c.name }), confirmText: t('Archive') });
  if (!ok) return;
  try { db.archive('customers', c.id); toast(t('Customer archived')); } catch (e) { handleError(e); }
}

export async function removeCustomer(c, after) {
  const l = customerLinks(c.id);
  if (l.orders || l.invoices || l.payments) {
    const ok = await confirmDialog({ title: t('Cannot delete this customer'), message: t('{name} has {orders} order(s), {invoices} invoice(s) and {payments} payment(s). Deleting would break your transaction history. Archive the customer instead?', { name: c.name, orders: l.orders, invoices: l.invoices, payments: l.payments }), confirmText: t('Archive instead') });
    if (ok) { try { db.archive('customers', c.id); toast(t('Customer archived')); after && after(); } catch (e) { handleError(e); } }
    return;
  }
  const ok = await confirmDialog({ title: t('Delete customer?'), message: l.measurements ? t('This permanently deletes {name} and {n} measurement record(s). This cannot be undone.', { name: c.name, n: l.measurements }) : t('This permanently deletes {name}. This cannot be undone.', { name: c.name }), confirmText: t('Delete'), tone: 'danger' });
  if (!ok) return;
  try { deleteCustomer(c.id); toast(t('Customer deleted')); after && after(); } catch (e) { handleError(e); }
}

function body() {
  const all = list();
  const { items, more, total } = paginate(all, state.shown);
  if (!total) {
    const none = !db.getAll('customers').length;
    return emptyState(none
      ? { iconName: 'users', title: t('No customers yet'), text: t('Add your first customer to start taking orders and measurements.'), action: `<button class="btn btn-primary" data-action="new">${icon('user-plus', 18)}<span>${t('Add Customer')}</span></button>` }
      : { iconName: 'search', title: t('No matching customers'), text: t('Try a different name, phone number or customer ID.') });
  }
  return `
    <p class="muted sm mb-2">${total === 1 ? t('{n} customer', { n: total }) : t('{n} customers', { n: total })}</p>
    <div class="card d-only"><div class="table-wrap"><table class="table">
      <thead><tr><th>${t('Customer')}</th><th>${t('Phone')}</th><th>${t('Customer ID')}</th><th class="r">${t('Orders')}</th><th class="r">${t('Outstanding')}</th><th>${t('Added')}</th><th></th></tr></thead>
      <tbody>${items.map((c) => {
        const f = customerFinance(c.id);
        return `<tr class="clickable" data-id="${c.id}">
          <td><div class="row" style="flex-wrap:nowrap"><div class="avatar">${esc(initials(c.name))}</div><div><div class="cell-title">${esc(c.name)} ${c.status === 'archived' ? badge(t('Archived'), 'muted') : ''}</div><div class="cell-sub">${esc(c.email || c.preferredStyle || '')}</div></div></div></td>
          <td class="nowrap">${esc(c.phone || '—')}</td><td class="nowrap">${esc(c.code)}</td>
          <td class="r">${f.orderCount}</td><td class="r nowrap ${f.outstanding > 0 ? 'text-danger strong' : ''}">${money(f.outstanding)}</td>
          <td class="nowrap">${fmtDate(c.createdAt)}</td>
          <td class="cell-actions">
            ${c.whatsapp || c.phone ? `<a class="icon-btn sm" href="${esc(waLink(c.whatsapp || c.phone))}" target="_blank" rel="noopener" title="${t('WhatsApp')}" aria-label="${t('WhatsApp {name}', { name: esc(c.name) })}">${icon('message-circle', 18)}</a>` : ''}
            <button class="icon-btn sm" data-edit="${c.id}" title="${t('Edit')}" aria-label="${t('Edit {name}', { name: esc(c.name) })}">${icon('pencil', 18)}</button>
            <button class="icon-btn sm" data-more="${c.id}" title="${t('More actions')}" aria-label="${t('More actions for {name}', { name: esc(c.name) })}">${icon('ellipsis', 18)}</button>
          </td></tr>`;
      }).join('')}</tbody></table></div></div>
    <div class="m-only m-list">${items.map((c) => {
      const f = customerFinance(c.id);
      return `<div class="m-card" data-id="${c.id}" role="link" tabindex="0">
        <div class="m-card-top">
          <div class="row" style="flex-wrap:nowrap;min-width:0"><div class="avatar">${esc(initials(c.name))}</div><div style="min-width:0"><div class="m-card-title truncate">${esc(c.name)}</div><div class="m-card-sub">${esc([c.phone, c.code].filter(Boolean).join(' · '))}</div></div></div>
          <button class="icon-btn sm" data-more="${c.id}" aria-label="${t('Actions for {name}', { name: esc(c.name) })}">${icon('ellipsis', 18)}</button>
        </div>
        <div class="m-card-meta"><span>${f.orderCount === 1 ? t('{n} order', { n: f.orderCount }) : t('{n} orders', { n: f.orderCount })}</span>${f.outstanding > 0 ? `<span class="text-danger strong">${t('{amount} outstanding', { amount: money(f.outstanding) })}</span>` : ''}${c.status === 'archived' ? badge(t('Archived'), 'muted') : ''}</div>
      </div>`;
    }).join('')}</div>
    ${moreButton(more)}`;
}

export async function render(el, { query, setQuery }) {
  if (query.q !== undefined) state.q = query.q;
  el.innerHTML = `
    ${pageHeader({
      title: t('Customers'), subtitle: t('Manage customer details, measurements and history'),
      actions: `<button class="btn btn-secondary" data-action="export">${icon('file-spreadsheet', 18)}<span>${t('Export CSV')}</span></button>
                <button class="btn btn-primary" data-action="new">${icon('user-plus', 18)}<span>${t('Add Customer')}</span></button>`,
    })}
    <div class="toolbar">
      <div class="search-box">${icon('search', 18)}<input type="search" id="c-q" placeholder="${t('Search name, phone or customer ID')}" value="${esc(state.q)}" aria-label="${t('Search customers')}"></div>
      <select id="c-status" aria-label="${t('Filter by status')}">
        <option value="active" ${state.status === 'active' ? 'selected' : ''}>${t('Active customers')}</option>
        <option value="archived" ${state.status === 'archived' ? 'selected' : ''}>${t('Archived')}</option>
        <option value="all" ${state.status === 'all' ? 'selected' : ''}>${t('All customers')}</option>
      </select>
      <select id="c-sort" aria-label="${t('Sort customers')}">
        <option value="name" ${state.sort === 'name' ? 'selected' : ''}>${t('Sort: Name A–Z')}</option>
        <option value="latest" ${state.sort === 'latest' ? 'selected' : ''}>${t('Sort: Latest added')}</option>
        <option value="oldest" ${state.sort === 'oldest' ? 'selected' : ''}>${t('Sort: Oldest first')}</option>
        <option value="outstanding" ${state.sort === 'outstanding' ? 'selected' : ''}>${t('Sort: Outstanding')}</option>
      </select>
    </div>
    <div id="c-body">${body()}</div>`;

  const bodyEl = el.querySelector('#c-body');
  const rerender = () => { bodyEl.innerHTML = body(); };
  el.querySelector('#c-q').addEventListener('input', debounce((e) => { state.q = e.target.value; state.shown = 50; setQuery({ q: state.q }); rerender(); }, 150));
  el.querySelector('#c-status').addEventListener('change', (e) => { state.status = e.target.value; state.shown = 50; rerender(); });
  el.querySelector('#c-sort').addEventListener('change', (e) => { state.sort = e.target.value; rerender(); });

  el.addEventListener('click', (e) => {
    const a = e.target.closest('[data-action]');
    if (a?.dataset.action === 'new') return openCustomerForm(null, { onSaved: (c) => (location.hash = `#/customers/${c.id}`) });
    if (a?.dataset.action === 'export') { const n = exportCSV('customers'); toast(t('Exported {n} customers', { n })); return; }
    if (a?.dataset.action === 'more') { state.shown += 50; rerender(); return; }
    const edit = e.target.closest('[data-edit]');
    if (edit) return openCustomerForm(edit.dataset.edit);
    const more = e.target.closest('[data-more]');
    if (more) { e.stopPropagation(); return customerActions(db.getById('customers', more.dataset.more)); }
    if (e.target.closest('a')) return;
    const row = e.target.closest('[data-id]');
    if (row) location.hash = `#/customers/${row.dataset.id}`;
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('.m-card[data-id]')) location.hash = `#/customers/${e.target.dataset.id}`;
  });

  if (query.new) { setQuery({ new: '' }); openCustomerForm(null, { onSaved: (c) => (location.hash = `#/customers/${c.id}`) }); }
}
