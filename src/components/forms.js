// Modal forms shared across pages and quick actions.
import * as db from '../services/storage.js';
import { openModal, toast, handleError, clearFormErrors, options, confirmDialog } from './ui.js';
import { comboHTML, bindCombo, customerSource, customerLabel } from './combo.js';
import { formToObject } from '../utils/dom.js';
import { esc, money, fmtDate, number } from '../utils/format.js';
import { icon } from '../utils/icons.js';
import { today } from '../utils/date.js';
import { createCustomer, updateCustomer } from '../services/customer.js';
import { createMeasurement, updateMeasurement, createTemplate, updateTemplate } from '../services/measurement.js';
import { createClothingType, updateClothingType, categories } from '../services/catalog.js';
import { recordPayment, recordOrderPayment, updatePayment, PAYMENT_TYPES } from '../services/payment.js';
import { createExpense, updateExpense } from '../services/expense.js';
import { updateInvoice } from '../services/invoice.js';
import { invoiceFinance, orderFinance, invoiceTotals } from '../services/financial.js';
import { PAYMENT_METHODS, EXPENSE_CATEGORIES, categoryLabel } from '../services/seed.js';
import { round2 } from '../utils/format.js';
import { ValidationError } from '../utils/validation.js';
import { t, td } from '../i18n/i18n.js';

/** Render a labelled form field. */
export function field({ label, name, type = 'text', value = '', required = false, hint = '', attrs = '', opts = null, placeholder = '', cls = '' }) {
  const id = `f-${name}-${Math.random().toString(36).slice(2, 6)}`;
  const req = required ? 'required' : '';
  let control;
  if (type === 'textarea') control = `<textarea id="${id}" name="${name}" rows="3" placeholder="${esc(placeholder)}" ${req} ${attrs}>${esc(value)}</textarea>`;
  else if (type === 'select') control = `<select id="${id}" name="${name}" ${req} ${attrs}>${opts}</select>`;
  else if (type === 'money') control = `<div class="input-affix"><span>${esc(db.getSettings().currency.symbol)}</span><input id="${id}" name="${name}" type="number" inputmode="decimal" step="0.01" min="0" value="${esc(value)}" placeholder="0.00" data-type="number" ${req} ${attrs}></div>`;
  else control = `<input id="${id}" name="${name}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${type === 'number' ? 'inputmode="decimal" data-type="number"' : ''} ${type === 'tel' ? 'inputmode="tel" autocomplete="tel"' : ''} ${req} ${attrs}>`;
  return `<div class="field ${cls}"><label class="label" for="${id}">${esc(label)}${required ? ' <span class="req">*</span>' : ''}</label>${control}${hint ? `<span class="hint">${esc(hint)}</span>` : ''}</div>`;
}

const footer = (submitLabel, formId) => `<button type="button" class="btn btn-ghost" data-close>${t('Cancel')}</button><button type="submit" form="${formId}" class="btn btn-primary">${icon('save', 18)}<span>${esc(submitLabel)}</span></button>`;

/** Wire a form's submit to a save function with error handling. */
function onSubmit(el, close, save) {
  const form = el.querySelector('form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    clearFormErrors(form);
    try {
      const result = save(formToObject(form), form);
      if (result !== false) close(result);
    } catch (err) { handleError(err, form); }
  });
  return form;
}

// ---------------- Customer ----------------

export function openCustomerForm(id = null, { onSaved } = {}) {
  const c = id ? db.getById('customers', id) : {};
  openModal({
    title: id ? t('Edit Customer') : t('New Customer'),
    body: `<form id="customer-form" class="form grid-2" novalidate>
      ${field({ label: t('Full Name'), name: 'name', value: c.name, required: true, cls: 'span-2', attrs: 'autocomplete="name" maxlength="120"' })}
      ${field({ label: t('Phone Number'), name: 'phone', type: 'tel', value: c.phone, placeholder: '012-345 6789' })}
      ${field({ label: t('WhatsApp Number'), name: 'whatsapp', type: 'tel', value: c.whatsapp, placeholder: t('Same as phone if blank') })}
      ${field({ label: t('Email'), name: 'email', type: 'email', value: c.email, attrs: 'autocomplete="email"' })}
      ${field({ label: t('Gender (optional)'), name: 'gender', type: 'select', opts: options([{ value: 'male', label: t('Male') }, { value: 'female', label: t('Female') }], c.gender, t('Not specified')) })}
      ${field({ label: t('Address'), name: 'address', type: 'textarea', value: c.address, cls: 'span-2' })}
      ${field({ label: t('Preferred Clothing Style'), name: 'preferredStyle', value: c.preferredStyle, cls: 'span-2', placeholder: t('e.g. Slim fit, Cekak Musang collar') })}
      ${field({ label: t('Customer Notes'), name: 'notes', type: 'textarea', value: c.notes, cls: 'span-2' })}
    </form>`,
    footer: footer(id ? t('Save Changes') : t('Add Customer'), 'customer-form'),
    onMount(el, close) {
      onSubmit(el, close, (data) => {
        const rec = id ? updateCustomer(id, data) : createCustomer(data);
        toast(id ? t('Customer updated') : t('Customer {code} added', { code: rec.code }));
        onSaved && onSaved(rec);
        return rec;
      });
    },
  });
}

// ---------------- Measurement ----------------

export function openMeasurementForm({ id = null, customerId = '', templateId = '', clothingTypeId = '', onSaved } = {}) {
  const m = id ? db.getById('measurements', id) : null;
  const settings = db.getSettings();
  const templates = db.getAll('measurementTemplates').filter((tp) => tp.status !== 'archived' || tp.id === m?.templateId);
  const ct = db.getById('clothingTypes', clothingTypeId);
  let tplId = m?.templateId || templateId || ct?.templateId || templates[0]?.id || '';
  let fieldsSnapshot = m?.fields || null;

  const fieldsHTML = () => {
    const fields = fieldsSnapshot || db.getById('measurementTemplates', tplId)?.fields || [];
    if (!fields.length) return `<p class="muted">${t('This template has no fields.')}</p>`;
    return fields.map((f) => `<div class="field"><label class="label" for="mv-${f.key}">${esc(td(f.label))}</label>
      <input id="mv-${f.key}" name="v_${f.key}" type="number" inputmode="decimal" step="0.01" min="0" max="1000" value="${m?.values?.[f.key] ?? ''}" data-type="number"></div>`).join('');
  };

  openModal({
    title: id ? t('Edit Measurement') : t('New Measurement'), size: 'lg',
    body: `<form id="ms-form" class="form" novalidate>
      <div class="grid-2">
        ${m ? `<div class="field"><span class="label">${t('Customer')}</span><div class="readonly">${esc(customerLabel(m.customerId))}</div><input type="hidden" name="customerId" value="${m.customerId}"></div>` : comboHTML({ name: 'customerId', value: customerId, label: t('Customer'), placeholder: t('Search customer name or phone…'), required: true })}
        ${field({ label: t('Measurement Template'), name: 'templateId', type: 'select', opts: options(templates.map((tp) => ({ value: tp.id, label: td(tp.name) })), tplId) })}
        ${field({ label: t('Measurement Name'), name: 'name', value: m?.name || db.getById('measurementTemplates', tplId)?.name || '', required: true, placeholder: t('e.g. Baju Melayu – Raya 2026') })}
        ${field({ label: t('Measurement Date'), name: 'date', type: 'date', value: m?.date || today(), required: true })}
        ${field({ label: t('Unit'), name: 'unit', type: 'select', opts: options([{ value: 'in', label: t('Inches (in)') }, { value: 'cm', label: t('Centimeters (cm)') }], m?.unit || settings.measurement.unit) })}
        ${field({ label: t('Clothing Type (optional)'), name: 'clothingTypeId', type: 'select', opts: options(db.getAll('clothingTypes', { includeArchived: false }).map((c) => ({ value: c.id, label: td(c.name) })), m?.clothingTypeId || clothingTypeId, '—') })}
      </div>
      <h3 class="form-section">${t('Measurements')} ${m ? `<span class="muted sm">${t('(fields are fixed for this record)')}</span>` : ''}</h3>
      <div class="measure-grid" id="ms-fields">${fieldsHTML()}</div>
      ${field({ label: t('Measurement Notes'), name: 'notes', type: 'textarea', value: m?.notes, placeholder: t('Posture, fit preference, etc.') })}
    </form>`,
    footer: footer(id ? t('Save Changes') : t('Save Measurement'), 'ms-form'),
    onMount(el, close) {
      if (!m) bindCombo(el, 'customerId', { source: customerSource, labelFor: customerLabel });
      const tplSel = el.querySelector('[name=templateId]');
      const nameInput = el.querySelector('[name=name]');
      tplSel.addEventListener('change', async () => {
        if (m && fieldsSnapshot) {
          const ok = await confirmDialog({ title: t('Switch template?'), message: t('This record will use the new template\'s fields. Values for fields with the same name are kept.'), confirmText: t('Switch') });
          if (!ok) { tplSel.value = tplId; return; }
        }
        const prevName = db.getById('measurementTemplates', tplId)?.name;
        tplId = tplSel.value;
        fieldsSnapshot = null;
        // Keep entered values where field keys match
        const vals = Object.fromEntries([...el.querySelectorAll('#ms-fields input')].map((i) => [i.name, i.value]));
        el.querySelector('#ms-fields').innerHTML = fieldsHTML();
        el.querySelectorAll('#ms-fields input').forEach((i) => { if (vals[i.name]) i.value = vals[i.name]; });
        if (!nameInput.value || nameInput.value === prevName) nameInput.value = db.getById('measurementTemplates', tplId)?.name || '';
      });
      el.querySelector('[name=clothingTypeId]').addEventListener('change', (e) => {
        const c = db.getById('clothingTypes', e.target.value);
        if (c?.templateId && c.templateId !== tplSel.value && !m) { tplSel.value = c.templateId; tplSel.dispatchEvent(new Event('change')); }
      });
      onSubmit(el, close, (d) => {
        const values = {};
        for (const [k, v] of Object.entries(d)) if (k.startsWith('v_')) values[k.slice(2)] = v;
        const data = { customerId: d.customerId, templateId: d.templateId, name: d.name, date: d.date, unit: d.unit, clothingTypeId: d.clothingTypeId, notes: d.notes, values };
        const rec = m ? updateMeasurement(m.id, data) : createMeasurement(data);
        toast(m ? t('Measurement updated') : t('Measurement saved'));
        onSaved && onSaved(rec);
        return rec;
      });
    },
  });
}

// ---------------- Payment ----------------

/**
 * Record or edit a payment. Pass orderId or invoiceId to preselect, or paymentId to edit.
 */
export function openPaymentForm({ orderId = '', invoiceId = '', paymentId = '', onSaved } = {}) {
  const p = paymentId ? db.getById('payments', paymentId) : null;
  const settings = db.getSettings();
  // Selection key: "inv:<id>" for invoices, "ord:<id>" for un-invoiced orders.
  let sel = p ? `inv:${p.invoiceId}` : invoiceId ? `inv:${invoiceId}` : '';
  if (!sel && orderId) {
    const inv = db.getAll('invoices').find((i) => i.orderId === orderId && i.state !== 'cancelled' && invoiceFinance(i).balance > 0);
    sel = inv ? `inv:${inv.id}` : `ord:${orderId}`;
  }

  const source = (q) => {
    const s = q.trim().toLowerCase();
    const out = [];
    for (const inv of db.getAll('invoices')) {
      if (inv.state === 'cancelled') continue;
      const f = invoiceFinance(inv);
      if (f.balance <= 0 && `inv:${inv.id}` !== sel) continue;
      const ord = db.getById('orders', inv.orderId);
      const label = `${inv.number} — ${inv.customerSnapshot?.name || ''}`;
      if (s && !`${label} ${ord?.number || ''}`.toLowerCase().includes(s)) continue;
      out.push({ value: `inv:${inv.id}`, label, sub: `${ord ? ord.number + ' · ' : ''}${t('Balance {amount}', { amount: money(f.balance) })}` });
    }
    for (const o of db.getAll('orders')) {
      if (o.status === 'cancelled') continue;
      if (db.getAll('invoices').some((i) => i.orderId === o.id && i.state !== 'cancelled')) continue;
      const f = orderFinance(o);
      if (f.balance <= 0) continue;
      const name = db.getById('customers', o.customerId)?.name || '';
      const label = `${o.number} — ${name}`;
      if (s && !label.toLowerCase().includes(s)) continue;
      out.push({ value: `ord:${o.id}`, label, sub: t('Not invoiced yet · Balance {amount}', { amount: money(f.balance) }) });
    }
    return out.sort((a, b) => b.label.localeCompare(a.label));
  };
  const labelFor = (v) => {
    const [k, id] = v.split(':');
    if (k === 'inv') { const i = db.getById('invoices', id); return i ? `${i.number} — ${i.customerSnapshot?.name || ''}` : ''; }
    const o = db.getById('orders', id); return o ? `${o.number} — ${db.getById('customers', o.customerId)?.name || ''}` : '';
  };
  const balanceOf = (v) => {
    if (!v) return null;
    const [k, id] = v.split(':');
    if (k === 'inv') { const i = db.getById('invoices', id); if (!i) return null; const f = invoiceFinance(i); return { total: i.total, paid: f.paid - (p && p.invoiceId === id ? p.amount : 0), balance: round2(i.total - f.paid + (p && p.invoiceId === id ? p.amount : 0)) }; }
    const o = db.getById('orders', id); if (!o) return null; const f = orderFinance(o); return { total: f.billed, paid: f.paid, balance: f.balance };
  };

  openModal({
    title: p ? t('Edit Payment {number}', { number: esc(p.number) }) : t('Record Payment'),
    body: `<form id="pay-form" class="form" novalidate>
      ${p ? `<div class="field"><span class="label">${t('Invoice')}</span><div class="readonly">${esc(labelFor(sel))}</div></div>` : comboHTML({ name: 'target', value: sel, label: t('Invoice or Order'), placeholder: t('Search invoice, order or customer…'), required: true })}
      <div class="balance-box" id="bal-box"></div>
      <div class="grid-2">
        ${field({ label: t('Payment Amount'), name: 'amount', type: 'money', value: p?.amount ?? '', required: true })}
        ${field({ label: t('Payment Date'), name: 'date', type: 'date', value: p?.date || today(), required: true })}
        ${field({ label: t('Payment Method'), name: 'method', type: 'select', opts: options(PAYMENT_METHODS.map((m) => ({ value: m.key, label: t(m.label) })), p?.method || settings.app.defaultPaymentMethod) })}
        ${field({ label: t('Payment Type'), name: 'type', type: 'select', opts: options(Object.entries(PAYMENT_TYPES).map(([value, label]) => ({ value, label: t(label) })), p?.type || '', t('Automatic')) })}
        ${field({ label: t('Reference (optional)'), name: 'reference', value: p?.reference, placeholder: t('Bank ref / transaction ID'), cls: 'span-2' })}
      </div>
      ${field({ label: t('Payment Notes'), name: 'notes', type: 'textarea', value: p?.notes })}
      <label class="check"><input type="checkbox" name="allowOverpay"> <span>${t('Allow overpayment (amount more than balance)')}</span></label>
      <p class="hint">${icon('info', 14)} ${t('Do not record card numbers or other sensitive payment credentials.')}</p>
    </form>`,
    footer: footer(p ? t('Save Changes') : t('Record Payment'), 'pay-form'),
    onMount(el, close) {
      const box = el.querySelector('#bal-box');
      const amount = el.querySelector('[name=amount]');
      const showBal = (v) => {
        const b = balanceOf(v);
        box.innerHTML = b ? `<div><span>${t('Total')}</span><strong>${money(b.total)}</strong></div><div><span>${t('Paid')}</span><strong>${money(b.paid)}</strong></div><div><span>${t('Balance')}</span><strong class="${b.balance > 0 ? 'text-danger' : 'text-success'}">${money(b.balance)}</strong></div>
          ${b.balance > 0 && !p ? `<button type="button" class="btn btn-sm btn-soft" data-fill="${b.balance}">${t('Pay full balance')}</button>` : ''}` : '';
        box.hidden = !b;
        box.querySelector('[data-fill]')?.addEventListener('click', (e) => { amount.value = e.target.dataset.fill; });
      };
      if (!p) bindCombo(el, 'target', { source, labelFor, onSelect: (v) => { sel = v; showBal(v); } });
      showBal(sel);
      onSubmit(el, close, (d) => {
        let rec;
        const base = { amount: d.amount, date: d.date, method: d.method, type: d.type, reference: d.reference, notes: d.notes, allowOverpay: d.allowOverpay };
        if (p) rec = updatePayment(p.id, base);
        else {
          const target = d.target || sel;
          if (!target) throw new ValidationError([{ field: 'target', message: t('Choose an invoice or order to pay.') }]);
          const [k, id] = target.split(':');
          rec = k === 'inv' ? recordPayment({ ...base, invoiceId: id }) : recordOrderPayment(id, base);
        }
        toast(p ? t('Payment updated') : t('Payment {number} recorded', { number: rec.number }), { action: !p ? { label: t('Receipt'), onClick: () => (location.hash = `#/payments?view=${rec.id}`) } : null });
        onSaved && onSaved(rec);
        return rec;
      });
    },
  });
}

// ---------------- Expense ----------------

export function openExpenseForm(id = null, { onSaved } = {}) {
  const x = id ? db.getById('expenses', id) : {};
  openModal({
    title: id ? t('Edit Expense') : t('Add Expense'),
    body: `<form id="exp-form" class="form grid-2" novalidate>
      ${field({ label: t('Expense Date'), name: 'date', type: 'date', value: x.date || today(), required: true })}
      ${field({ label: t('Category'), name: 'category', type: 'select', opts: options(EXPENSE_CATEGORIES.map((c) => ({ value: c, label: categoryLabel(c) })), x.category || '', t('Choose category')), required: true })}
      ${field({ label: t('Description'), name: 'description', value: x.description, required: true, cls: 'span-2', placeholder: t('e.g. Cotton fabric 20m') })}
      ${field({ label: t('Amount'), name: 'amount', type: 'money', value: x.amount ?? '', required: true })}
      ${field({ label: t('Payment Method'), name: 'method', type: 'select', opts: options(PAYMENT_METHODS.map((m) => ({ value: m.key, label: t(m.label) })), x.method || 'cash') })}
      ${field({ label: t('Notes'), name: 'notes', type: 'textarea', value: x.notes, cls: 'span-2' })}
    </form>`,
    footer: footer(id ? t('Save Changes') : t('Add Expense'), 'exp-form'),
    onMount(el, close) {
      onSubmit(el, close, (d) => {
        const rec = id ? updateExpense(id, d) : createExpense(d);
        toast(id ? t('Expense updated') : t('Expense added'));
        onSaved && onSaved(rec);
        return rec;
      });
    },
  });
}

// ---------------- Clothing type ----------------

export function openClothingForm(id = null, { onSaved } = {}) {
  const c = id ? db.getById('clothingTypes', id) : {};
  const cats = categories();
  openModal({
    title: id ? t('Edit Clothing Type') : t('New Clothing Type'),
    body: `<form id="ct-form" class="form grid-2" novalidate>
      ${field({ label: t('Clothing Name'), name: 'name', value: c.name, required: true, cls: 'span-2' })}
      ${field({ label: t('Category'), name: 'category', value: c.category, attrs: 'list="cat-list"', placeholder: t('e.g. Traditional') })}
      <datalist id="cat-list">${cats.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      ${field({ label: t('Base Price'), name: 'basePrice', type: 'money', value: c.basePrice ?? '', required: true })}
      ${field({ label: t('Estimated Production Days'), name: 'productionDays', type: 'number', value: c.productionDays ?? 7, attrs: 'min="0" step="1"' })}
      ${field({ label: t('Measurement Template'), name: 'templateId', type: 'select', opts: options(db.getAll('measurementTemplates', { includeArchived: false }).map((tp) => ({ value: tp.id, label: td(tp.name) })), c.templateId, t('None')) })}
      ${field({ label: t('Default Fabric Type'), name: 'defaultFabric', value: c.defaultFabric })}
      ${field({ label: t('Description'), name: 'description', type: 'textarea', value: c.description, cls: 'span-2' })}
      ${field({ label: t('Default Notes'), name: 'defaultNotes', type: 'textarea', value: c.defaultNotes, cls: 'span-2' })}
      ${id ? `<p class="hint span-2">${t('Changing the price only affects new orders. Existing orders and invoices keep their agreed price.')}</p>` : ''}
    </form>`,
    footer: footer(id ? t('Save Changes') : t('Add Clothing Type'), 'ct-form'),
    onMount(el, close) {
      onSubmit(el, close, (d) => {
        const rec = id ? updateClothingType(id, d) : createClothingType(d);
        toast(id ? t('Clothing type updated') : t('Clothing type added'));
        onSaved && onSaved(rec);
        return rec;
      });
    },
  });
}

// ---------------- Measurement template ----------------

export function openTemplateForm(id = null, { onSaved } = {}) {
  const tpl = id ? db.getById('measurementTemplates', id) : { fields: [] };
  const row = (f = { key: '', label: '' }) => `<div class="tpl-row" draggable="false">
      <input type="hidden" data-k value="${esc(f.key)}">
      <input type="text" data-l value="${esc(f.label)}" placeholder="${t('Field label, e.g. Chest')}" aria-label="${t('Field label')}">
      <button type="button" class="icon-btn sm" data-up aria-label="${t('Move up')}">${icon('chevron-down', 16, 'flip')}</button>
      <button type="button" class="icon-btn sm" data-down aria-label="${t('Move down')}">${icon('chevron-down', 16)}</button>
      <button type="button" class="icon-btn sm danger" data-del aria-label="${t('Remove field')}">${icon('trash-2', 16)}</button>
    </div>`;
  openModal({
    title: id ? t('Edit Measurement Template') : t('New Measurement Template'), size: 'lg',
    body: `<form id="tpl-form" class="form" novalidate>
      ${field({ label: t('Template Name'), name: 'name', value: tpl.name, required: true, placeholder: t('e.g. Jubah') })}
      <div class="field"><span class="label">${t('Measurement Fields')}</span>
        <div class="tpl-rows" id="tpl-rows">${(tpl.fields.length ? tpl.fields : [{}, {}, {}]).map(row).join('')}</div>
        <button type="button" class="btn btn-soft btn-sm" id="tpl-add">${icon('plus', 16)}<span>${t('Add field')}</span></button>
      </div>
      ${field({ label: t('Notes'), name: 'notes', type: 'textarea', value: tpl.notes })}
      ${id ? `<p class="hint">${t('Existing measurement records keep their original fields when you edit a template.')}</p>` : ''}
    </form>`,
    footer: footer(id ? t('Save Template') : t('Create Template'), 'tpl-form'),
    onMount(el, close) {
      const rows = el.querySelector('#tpl-rows');
      el.querySelector('#tpl-add').onclick = () => { rows.insertAdjacentHTML('beforeend', row()); rows.lastElementChild.querySelector('[data-l]').focus(); };
      rows.addEventListener('click', (e) => {
        const r = e.target.closest('.tpl-row');
        if (!r) return;
        if (e.target.closest('[data-del]')) r.remove();
        if (e.target.closest('[data-up]') && r.previousElementSibling) r.parentNode.insertBefore(r, r.previousElementSibling);
        if (e.target.closest('[data-down]') && r.nextElementSibling) r.parentNode.insertBefore(r.nextElementSibling, r);
      });
      rows.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && e.target.matches('[data-l]')) { e.preventDefault(); el.querySelector('#tpl-add').click(); }
      });
      onSubmit(el, close, (d) => {
        const fields = [...rows.querySelectorAll('.tpl-row')].map((r) => ({ key: r.querySelector('[data-k]').value, label: r.querySelector('[data-l]').value }));
        const rec = id ? updateTemplate(id, { name: d.name, notes: d.notes, fields }) : createTemplate({ name: d.name, notes: d.notes, fields });
        toast(id ? t('Template updated') : t('Template created'));
        onSaved && onSaved(rec);
        return rec;
      });
    },
  });
}

// ---------------- Invoice edit ----------------

export function openInvoiceForm(id, { onSaved } = {}) {
  const inv = db.getById('invoices', id);
  const hasPayments = db.getAll('payments').some((p) => p.invoiceId === id);
  const line = (it = { name: '', description: '', quantity: 1, unitPrice: 0 }) => `<div class="inv-line">
    <input data-f="name" value="${esc(it.name)}" placeholder="${t('Item')}" aria-label="${t('Item')}">
    <input data-f="description" value="${esc(it.description)}" placeholder="${t('Description (optional)')}" aria-label="${t('Description')}">
    <input data-f="quantity" type="number" min="1" step="1" inputmode="numeric" value="${esc(it.quantity)}" aria-label="${t('Quantity')}">
    <input data-f="unitPrice" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(it.unitPrice)}" aria-label="${t('Unit price')}">
    <button type="button" class="icon-btn sm danger" data-del aria-label="${t('Remove line')}">${icon('trash-2', 16)}</button>
  </div>`;
  const s = db.getSettings().invoice;
  openModal({
    title: t('Edit Invoice {number}', { number: esc(inv.number) }), size: 'lg',
    body: `<form id="inv-form" class="form" novalidate>
      <div class="grid-3">
        ${field({ label: t('Invoice Date'), name: 'date', type: 'date', value: inv.date, required: true })}
        ${field({ label: t('Due Date'), name: 'dueDate', type: 'date', value: inv.dueDate })}
        ${field({ label: t('Status'), name: 'state', type: 'select', opts: options([{ value: 'draft', label: t('Draft') }, { value: 'issued', label: t('Issued') }, { value: 'cancelled', label: t('Cancelled') }], inv.state), attrs: hasPayments ? 'disabled' : '', hint: hasPayments ? t('Locked: invoice has payments') : '' })}
      </div>
      <div class="field"><span class="label">${t('Invoice Items')}</span>
        <div class="inv-lines-head"><span>${t('Item')}</span><span>${t('Description')}</span><span>${t('Qty')}</span><span>${t('Unit price')}</span><span></span></div>
        <div id="inv-lines">${inv.items.map(line).join('')}</div>
        <button type="button" class="btn btn-soft btn-sm" id="inv-add">${icon('plus', 16)}<span>${t('Add line')}</span></button>
      </div>
      <div class="grid-3">
        ${field({ label: t('Discount'), name: 'discount', type: 'money', value: inv.discount })}
        ${field({ label: t('Tax Label'), name: 'taxLabel', value: inv.taxLabel || (s.taxEnabled ? s.taxLabel : ''), placeholder: t('e.g. SST') })}
        ${field({ label: t('Tax Rate (%)'), name: 'taxRate', type: 'number', value: inv.taxRate || 0, attrs: 'min="0" max="100" step="0.01"' })}
      </div>
      <div class="totals-preview" id="inv-totals"></div>
      ${field({ label: t('Invoice Notes'), name: 'notes', type: 'textarea', value: inv.notes })}
    </form>`,
    footer: footer(t('Save Invoice'), 'inv-form'),
    onMount(el, close) {
      const lines = el.querySelector('#inv-lines');
      const readLines = () => [...lines.querySelectorAll('.inv-line')].map((r) => Object.fromEntries([...r.querySelectorAll('[data-f]')].map((i) => [i.dataset.f, i.type === 'number' ? Number(i.value) : i.value])));
      const preview = () => {
        const d = formToObject(el.querySelector('form'));
        const tt = invoiceTotals({ items: readLines(), discount: d.discount, taxRate: d.taxRate });
        el.querySelector('#inv-totals').innerHTML = `<div><span>${t('Subtotal')}</span><strong>${money(tt.subtotal)}</strong></div>${tt.discount ? `<div><span>${t('Discount')}</span><strong>- ${money(tt.discount)}</strong></div>` : ''}${tt.taxAmount ? `<div><span>${t('Tax')}</span><strong>${money(tt.taxAmount)}</strong></div>` : ''}<div class="grand"><span>${t('Total')}</span><strong>${money(tt.total)}</strong></div>`;
      };
      el.querySelector('#inv-add').onclick = () => { lines.insertAdjacentHTML('beforeend', line()); preview(); };
      lines.addEventListener('click', (e) => { if (e.target.closest('[data-del]')) { e.target.closest('.inv-line').remove(); preview(); } });
      el.querySelector('form').addEventListener('input', preview);
      preview();
      onSubmit(el, close, (d) => {
        const data = { date: d.date, dueDate: d.dueDate, discount: d.discount || 0, taxLabel: d.taxLabel, taxRate: d.taxRate || 0, notes: d.notes, items: readLines() };
        if (!hasPayments) data.state = d.state;
        const rec = updateInvoice(id, data);
        toast(t('Invoice updated'));
        onSaved && onSaved(rec);
        return rec;
      });
    },
  });
}

export { number, fmtDate };
