import * as db from '../services/storage.js';
import { pageHeader, emptyState, toast, handleError, options, showFormErrors, clearFormErrors, confirmDialog } from '../components/ui.js';
import { comboHTML, bindCombo, customerSource, customerLabel } from '../components/combo.js';
import { openCustomerForm, openMeasurementForm, field } from '../components/forms.js';
import { icon } from '../utils/icons.js';
import { esc, money, fmtDate, round2 } from '../utils/format.js';
import { today, addDays } from '../utils/date.js';
import { createOrder, updateOrder } from '../services/order.js';
import { orderTotals, itemTotal, invoicesForOrder } from '../services/financial.js';
import { measurementsForCustomer } from '../services/measurement.js';
import { ORDER_STATUSES, PAYMENT_METHODS } from '../services/seed.js';
import { uuid } from '../utils/id-generator.js';
import { ValidationError } from '../utils/validation.js';
import { t, td } from '../i18n/i18n.js';

// The order form keeps its own state; it must not be re-rendered by background data changes.
export const autoRefresh = false;

let f = null;          // form state
let dueTouched = false;

function blankItem() {
  return { id: uuid(), clothingTypeId: '', name: '', category: '', quantity: 1, unitPrice: 0, customPrice: null, measurementId: '', fabric: '', notes: '' };
}

function initState(params, query) {
  dueTouched = false;
  if (params.id) {
    const o = db.getById('orders', params.id);
    if (!o) return null;
    dueTouched = true;
    return { mode: 'edit', id: o.id, number: o.number, ...structuredClone(o) };
  }
  const s = {
    mode: 'new', customerId: query.customer && db.getById('customers', query.customer) ? query.customer : '',
    orderDate: today(), dueDate: '', items: [blankItem()], charges: [], discountType: 'amount', discountValue: 0,
    fabricInfo: '', notes: '', instructions: '', status: db.getSettings().app.defaultOrderStatus || 'confirmed',
    issueInvoice: false, depositAmount: 0, depositMethod: db.getSettings().app.defaultPaymentMethod || 'cash',
  };
  if (query.measurement) {
    const m = db.getById('measurements', query.measurement);
    if (m) {
      s.customerId = m.customerId;
      const ct = db.getById('clothingTypes', m.clothingTypeId) || db.getAll('clothingTypes', { includeArchived: false }).find((c) => c.templateId === m.templateId);
      Object.assign(s.items[0], { measurementId: m.id });
      if (ct) applyClothing(s.items[0], ct);
    }
  }
  return s;
}

function applyClothing(item, ct) {
  item.clothingTypeId = ct.id;
  item.name = ct.name;
  item.category = ct.category;
  item.unitPrice = Number(ct.basePrice) || 0;   // price snapshot
  if (!item.fabric) item.fabric = ct.defaultFabric || '';
  if (!item.notes) item.notes = ct.defaultNotes || '';
}

function suggestDue() {
  if (dueTouched || f.mode !== 'new') return;
  const days = Math.max(0, ...f.items.map((it) => db.getById('clothingTypes', it.clothingTypeId)?.productionDays || 0));
  f.dueDate = days ? addDays(f.orderDate, days) : '';
}

function clothingOptions(selected) {
  const types = db.getAll('clothingTypes').filter((c) => c.status !== 'archived' || c.id === selected);
  const cats = [...new Set(types.map((c) => c.category || 'General'))].sort();
  return `<option value="">${t('Choose clothing type…')}</option>` + cats.map((cat) => `<optgroup label="${esc(td(cat))}">${types.filter((c) => (c.category || 'General') === cat).map((c) => `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${esc(td(c.name))} — ${money(c.basePrice)}</option>`).join('')}</optgroup>`).join('');
}

function measurementOptions(item) {
  if (!f.customerId) return `<option value="">${t('Select a customer first')}</option>`;
  const ms = measurementsForCustomer(f.customerId);
  const ct = db.getById('clothingTypes', item.clothingTypeId);
  // Matching template first
  const sorted = [...ms].sort((a, b) => ((b.templateId === ct?.templateId) - (a.templateId === ct?.templateId)));
  return `<option value="">${t('No measurement')}</option>` + sorted.map((m) => `<option value="${m.id}" ${m.id === item.measurementId ? 'selected' : ''}>${esc(td(m.name))} · ${fmtDate(m.date)}</option>`).join('');
}

function itemHTML(it, i) {
  const ct = db.getById('clothingTypes', it.clothingTypeId);
  const priceChanged = ct && f.mode === 'edit' && Number(ct.basePrice) !== Number(it.unitPrice);
  return `<div class="item-card" data-item="${it.id}">
    <div class="item-card-head"><span class="item-num">${t('Item {n}', { n: i + 1 })}</span>
      <div class="row"><span class="item-total" data-total>${money(itemTotal(it))}</span>
      ${f.items.length > 1 ? `<button type="button" class="icon-btn sm danger" data-remove-item aria-label="${t('Remove item {n}', { n: i + 1 })}">${icon('trash-2', 16)}</button>` : ''}</div></div>
    <div class="item-grid">
      <div class="field wide full-sm"><label class="label">${t('Clothing Type')} <span class="req">*</span></label><select data-f="clothingTypeId" aria-label="${t('Clothing type')}">${clothingOptions(it.clothingTypeId)}</select></div>
      <div class="field"><label class="label">${t('Quantity')}</label><input type="number" data-f="quantity" min="1" step="1" inputmode="numeric" value="${esc(it.quantity)}" aria-label="${t('Quantity')}"></div>
      <div class="field"><label class="label">${t('Unit Price')}</label><div class="readonly mono" title="${t('Catalog price when added (snapshot)')}">${money(it.unitPrice)}</div>${priceChanged ? `<span class="hint">${t('Catalog now {amount}', { amount: money(ct.basePrice) })}</span>` : ''}</div>
      <div class="field"><label class="label">${t('Custom Price')}</label><div class="input-affix"><span>${esc(db.getSettings().currency.symbol)}</span><input type="number" data-f="customPrice" min="0" step="0.01" inputmode="decimal" placeholder="${t('Override')}" value="${it.customPrice ?? ''}" aria-label="${t('Custom price')}"></div></div>
      <div class="field wide"><label class="label">${t('Measurement')}</label>
        <div class="row" style="flex-wrap:nowrap"><select data-f="measurementId" aria-label="${t('Measurement')}" class="grow">${measurementOptions(it)}</select>
        <button type="button" class="btn btn-soft btn-sm" data-new-measure ${f.customerId ? '' : 'disabled'} title="${t('Create a new measurement')}">${icon('plus', 16)}<span>${t('New')}</span></button></div></div>
      <div class="field"><label class="label">${t('Fabric')}</label><input data-f="fabric" value="${esc(it.fabric)}" placeholder="${t('e.g. Cotton, navy')}" aria-label="${t('Fabric')}"></div>
      <div class="field wide full"><label class="label">${t('Item Notes')}</label><input data-f="notes" value="${esc(it.notes)}" placeholder="${t('Design details, collar, buttons…')}" aria-label="${t('Item notes')}"></div>
    </div></div>`;
}

function chargeHTML(c) {
  return `<div class="charge-row" data-charge="${c.id}">
    <input data-c="name" value="${esc(td(c.name))}" placeholder="${t('Charge name')}" aria-label="${t('Charge name')}">
    <div class="input-affix"><span>${esc(db.getSettings().currency.symbol)}</span><input type="number" data-c="amount" min="0" step="0.01" inputmode="decimal" value="${esc(c.amount)}" aria-label="${t('Charge amount')}"></div>
    <button type="button" class="icon-btn sm danger" data-remove-charge aria-label="${t('Remove charge')}">${icon('x', 16)}</button></div>`;
}

function totalsHTML() {
  const tt = orderTotals(f);
  return `<div><span>${t('Items')}</span><strong>${money(tt.itemsSubtotal)}</strong></div>
    ${tt.chargesTotal ? `<div><span>${t('Additional charges')}</span><strong>${money(tt.chargesTotal)}</strong></div>` : ''}
    ${tt.discountAmount ? `<div><span>${t('Discount')}</span><strong>- ${money(tt.discountAmount)}</strong></div>` : ''}
    <div class="grand"><span>${t('Total')}</span><strong>${money(tt.total)}</strong></div>`;
}

export async function render(el, { params, query, navigate }) {
  f = initState(params, query);
  if (!f) { el.innerHTML = emptyState({ iconName: 'clipboard-list', title: t('Order not found'), action: `<a class="btn btn-primary" href="#/orders">${t('Back to Orders')}</a>` }); return; }
  const isNew = f.mode === 'new';
  const invs = isNew ? [] : invoicesForOrder(f.id).filter((i) => i.state !== 'cancelled');
  const presets = db.getSettings().charges || [];

  el.innerHTML = `
    ${pageHeader({ title: isNew ? t('New Order') : t('Edit {number}', { number: esc(f.number) }), subtitle: isNew ? t('Order number is assigned when saved') : t('Status is changed from the order page'), back: isNew ? '#/orders' : `#/orders/${f.id}` })}
    ${invs.length ? `<div class="callout callout-warning mb-4">${icon('info', 18)}<p>${t('This order has invoice {numbers}. Invoices are snapshots and won\'t change automatically — use “Update invoice from order” on the order page after saving.', { numbers: invs.map((i) => esc(i.number)).join(', ') })}</p></div>` : ''}
    <form id="order-form" class="form" novalidate>
      <div class="card card-pad">
        <h2 class="card-title mb-4">${t('Customer &amp; Dates')}</h2>
        <div class="grid-2">
          <div class="span-2">
            ${comboHTML({ name: 'customerId', value: f.customerId, label: t('Customer'), placeholder: t('Search customer name, phone or ID…'), required: true })}
            <button type="button" class="btn btn-ghost btn-sm mt-2" data-new-customer>${icon('user-plus', 16)}<span>${t('New customer')}</span></button>
          </div>
          ${field({ label: t('Order Date'), name: 'orderDate', type: 'date', value: f.orderDate, required: true })}
          ${field({ label: t('Due Date (Expected Completion)'), name: 'dueDate', type: 'date', value: f.dueDate, hint: t('Suggested from the clothing production days') })}
          ${isNew ? field({ label: t('Initial Status'), name: 'status', type: 'select', opts: options(ORDER_STATUSES.filter((s) => ['pending', 'confirmed', 'cutting'].includes(s.key)).map((s) => ({ value: s.key, label: t(s.label) })), f.status) }) : ''}
        </div>
      </div>

      <div class="card card-pad">
        <div class="row-between mb-4"><h2 class="card-title">${t('Order Items')}</h2><button type="button" class="btn btn-soft btn-sm" data-add-item>${icon('plus', 16)}<span>${t('Add item')}</span></button></div>
        <div id="items">${f.items.map(itemHTML).join('')}</div>
      </div>

      <div class="card card-pad">
        <h2 class="card-title mb-2">${t('Additional Charges')}</h2>
        <div class="row mb-4">${presets.map((p) => `<button type="button" class="chip" data-preset="${p.id}">${icon('plus', 14)} ${esc(td(p.name))} · ${money(p.amount)}</button>`).join('')}<button type="button" class="chip" data-add-charge>${icon('plus', 14)} ${t('Custom charge')}</button></div>
        <div id="charges">${f.charges.map(chargeHTML).join('')}</div>
        <div class="grid-2 mt-4">
          <div class="field"><span class="label">${t('Discount')}</span>
            <div class="row" style="flex-wrap:nowrap">
              <div class="segmented" role="radiogroup" aria-label="${t('Discount type')}">
                <label><input type="radio" name="discountType" value="amount" ${f.discountType !== 'percent' ? 'checked' : ''}><span>${esc(db.getSettings().currency.symbol)}</span></label>
                <label><input type="radio" name="discountType" value="percent" ${f.discountType === 'percent' ? 'checked' : ''}><span>%</span></label>
              </div>
              <input type="number" name="discountValue" min="0" step="0.01" inputmode="decimal" value="${esc(f.discountValue || '')}" placeholder="0" aria-label="${t('Discount value')}" class="grow">
            </div></div>
          <div class="totals-preview" id="totals">${totalsHTML()}</div>
        </div>
      </div>

      <div class="card card-pad">
        <h2 class="card-title mb-4">${t('Fabric, Instructions &amp; Notes')}</h2>
        <div class="grid-2">
          ${field({ label: t('Fabric Information'), name: 'fabricInfo', type: 'textarea', value: f.fabricInfo, placeholder: t('Customer-supplied fabric, quantity, colour…') })}
          ${field({ label: t('Customer Instructions'), name: 'instructions', type: 'textarea', value: f.instructions, placeholder: t('Specific requests from the customer') })}
          ${field({ label: t('Order Notes (internal)'), name: 'notes', type: 'textarea', value: f.notes, cls: 'span-2' })}
        </div>
      </div>

      ${isNew ? `<div class="card card-pad">
        <h2 class="card-title mb-2">${t('Invoice &amp; Deposit')}</h2>
        <p class="muted sm mb-4">${t('Optionally issue an invoice now and record a deposit. You can also do this later from the order page.')}</p>
        <label class="check"><input type="checkbox" name="issueInvoice" ${f.issueInvoice ? 'checked' : ''}><span>${t('Issue invoice now')}</span></label>
        <div class="grid-2 mt-2">
          ${field({ label: t('Deposit Received Now'), name: 'depositAmount', type: 'money', value: f.depositAmount || '', hint: t('Records a payment and issues the invoice automatically') })}
          ${field({ label: t('Deposit Payment Method'), name: 'depositMethod', type: 'select', opts: options(PAYMENT_METHODS.map((m) => ({ value: m.key, label: t(m.label) })), f.depositMethod) })}
        </div>
      </div>` : ''}

      <div class="sticky-actions">
        <div class="sa-total"><span>${t('Order total')}</span><strong id="sa-total">${money(orderTotals(f).total)}</strong></div>
        <a class="btn btn-ghost" href="${isNew ? '#/orders' : `#/orders/${f.id}`}">${t('Cancel')}</a>
        <button type="submit" class="btn btn-primary">${icon('save', 18)}<span>${isNew ? t('Create Order') : t('Save Changes')}</span></button>
      </div>
    </form>`;

  const form = el.querySelector('#order-form');
  const itemsEl = el.querySelector('#items');
  const chargesEl = el.querySelector('#charges');
  const renderItems = () => { itemsEl.innerHTML = f.items.map(itemHTML).join(''); };
  const updateTotals = () => {
    el.querySelector('#totals').innerHTML = totalsHTML();
    el.querySelector('#sa-total').textContent = money(orderTotals(f).total);
    itemsEl.querySelectorAll('[data-item]').forEach((card) => {
      const it = f.items.find((x) => x.id === card.dataset.item);
      if (it) card.querySelector('[data-total]').textContent = money(itemTotal(it));
    });
  };
  const syncDue = () => { suggestDue(); form.querySelector('[name=dueDate]').value = f.dueDate; };

  const combo = bindCombo(el, 'customerId', {
    source: customerSource, labelFor: customerLabel,
    onSelect: (v) => {
      f.customerId = v;
      // Measurements belong to a customer: clear links that no longer match
      f.items.forEach((it) => { if (it.measurementId && db.getById('measurements', it.measurementId)?.customerId !== v) it.measurementId = ''; });
      renderItems();
    },
  });

  // Item field edits
  itemsEl.addEventListener('input', (e) => {
    const card = e.target.closest('[data-item]');
    const key = e.target.dataset.f;
    if (!card || !key) return;
    const it = f.items.find((x) => x.id === card.dataset.item);
    if (key === 'quantity') it.quantity = e.target.value === '' ? '' : Number(e.target.value);
    else if (key === 'customPrice') it.customPrice = e.target.value === '' ? null : Number(e.target.value);
    else if (key !== 'clothingTypeId' && key !== 'measurementId') it[key] = e.target.value;
    updateTotals();
  });
  itemsEl.addEventListener('change', (e) => {
    const card = e.target.closest('[data-item]');
    const key = e.target.dataset.f;
    if (!card) return;
    const it = f.items.find((x) => x.id === card.dataset.item);
    if (key === 'clothingTypeId') {
      const ct = db.getById('clothingTypes', e.target.value);
      if (ct) applyClothing(it, ct); else Object.assign(it, { clothingTypeId: '', name: '', unitPrice: 0 });
      syncDue();
      renderItems();
      updateTotals();
    }
    if (key === 'measurementId') it.measurementId = e.target.value;
  });
  itemsEl.addEventListener('click', (e) => {
    const card = e.target.closest('[data-item]');
    if (!card) return;
    if (e.target.closest('[data-remove-item]')) {
      f.items = f.items.filter((x) => x.id !== card.dataset.item);
      renderItems(); updateTotals(); syncDue();
    }
    if (e.target.closest('[data-new-measure]')) {
      const it = f.items.find((x) => x.id === card.dataset.item);
      openMeasurementForm({ customerId: f.customerId, clothingTypeId: it.clothingTypeId, onSaved: (m) => { it.measurementId = m.id; renderItems(); } });
    }
  });

  el.querySelector('[data-add-item]').addEventListener('click', () => {
    f.items.push(blankItem());
    renderItems();
    itemsEl.lastElementChild?.querySelector('select')?.focus();
  });
  el.querySelector('[data-new-customer]').addEventListener('click', () => openCustomerForm(null, { onSaved: (c) => { f.customerId = c.id; combo.set(c.id); renderItems(); } }));

  // Charges
  const renderCharges = () => { chargesEl.innerHTML = f.charges.map(chargeHTML).join(''); updateTotals(); };
  el.addEventListener('click', (e) => {
    const p = e.target.closest('[data-preset]');
    if (p) { const pr = presets.find((x) => x.id === p.dataset.preset); f.charges.push({ id: uuid(), name: pr.name, amount: pr.amount }); renderCharges(); }
    if (e.target.closest('[data-add-charge]')) { f.charges.push({ id: uuid(), name: '', amount: 0 }); renderCharges(); chargesEl.lastElementChild?.querySelector('input')?.focus(); }
    const rm = e.target.closest('[data-remove-charge]');
    if (rm) { f.charges = f.charges.filter((c) => c.id !== rm.closest('[data-charge]').dataset.charge); renderCharges(); }
  });
  chargesEl.addEventListener('input', (e) => {
    const row = e.target.closest('[data-charge]');
    const c = f.charges.find((x) => x.id === row.dataset.charge);
    if (e.target.dataset.c === 'amount') c.amount = Number(e.target.value) || 0; else c.name = e.target.value;
    updateTotals();
  });

  // Other fields
  form.addEventListener('input', (e) => {
    const n = e.target.name;
    if (!n) return;
    if (n === 'discountValue') f.discountValue = Number(e.target.value) || 0;
    else if (n === 'dueDate') { f.dueDate = e.target.value; dueTouched = true; }
    else if (n === 'orderDate') { f.orderDate = e.target.value; syncDue(); }
    else if (['fabricInfo', 'instructions', 'notes', 'status', 'depositMethod'].includes(n)) f[n] = e.target.value;
    else if (n === 'depositAmount') f.depositAmount = Number(e.target.value) || 0;
    if (['discountValue', 'discountType'].includes(n)) updateTotals();
  });
  form.addEventListener('change', (e) => {
    if (e.target.name === 'discountType') { f.discountType = e.target.value; updateTotals(); }
    if (e.target.name === 'issueInvoice') f.issueInvoice = e.target.checked;
    if (['status', 'depositMethod', 'orderDate'].includes(e.target.name)) f[e.target.name] = e.target.value;
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFormErrors(form);
    f.customerId = combo.get();
    const data = { ...f, items: f.items.filter((it) => it.clothingTypeId || it.name) };
    try {
      if (!data.items.length) throw new ValidationError([{ field: 'items', message: t('An order must have at least one item. Choose a clothing type.') }]);
      const total = orderTotals(data).total;
      if (isNew && f.depositAmount > total + 0.0001) throw new ValidationError([{ field: 'depositAmount', message: t('Deposit ({deposit}) cannot exceed the order total ({total}).', { deposit: money(f.depositAmount), total: money(total) }) }]);
      if (isNew && f.dueDate && f.dueDate < f.orderDate) throw new ValidationError([{ field: 'dueDate', message: t('Due date cannot be before the order date.') }]);
      if (data.items.some((it) => !it.measurementId) && data.items.some((it) => db.getById('clothingTypes', it.clothingTypeId)?.templateId && !it.measurementId) && f.customerId && measurementsForCustomer(f.customerId).length === 0) {
        const go = await confirmDialog({ title: t('No measurements linked'), message: t('This customer has no measurement records yet. Save the order anyway? You can add measurements later.'), confirmText: t('Save anyway') });
        if (!go) return;
      }
      let order;
      if (isNew) {
        order = createOrder(data, { issueInvoice: f.issueInvoice, deposit: f.depositAmount > 0 ? { amount: round2(f.depositAmount), method: f.depositMethod, date: f.orderDate } : null });
        toast(t('Order {number} created', { number: order.number }));
      } else {
        order = updateOrder(f.id, data);
        toast(t('Order updated'));
      }
      navigate(`#/orders/${order.id}`);
    } catch (err) {
      handleError(err, form);
    }
  });
}
