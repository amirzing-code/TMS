import * as db from '../services/storage.js';
import { pageHeader, emptyState, badge, confirmDialog, toast, handleError, options } from '../components/ui.js';
import { openClothingForm } from '../components/forms.js';
import { icon } from '../utils/icons.js';
import { esc, money, round2 } from '../utils/format.js';
import { debounce } from '../utils/dom.js';
import { categories, deleteClothingType, clothingUsage } from '../services/catalog.js';
import { exportCSV } from '../services/import-export.js';
import { uuid } from '../utils/id-generator.js';
import { t, td } from '../i18n/i18n.js';

const state = { tab: 'types', q: '', cat: '', status: 'active' };

function typesBody() {
  const s = state.q.trim().toLowerCase();
  const list = db.getAll('clothingTypes').filter((c) => {
    if (state.status !== 'all' && (c.status || 'active') !== state.status) return false;
    if (state.cat && c.category !== state.cat) return false;
    return !s || c.name.toLowerCase().includes(s) || (c.description || '').toLowerCase().includes(s) || (c.category || '').toLowerCase().includes(s);
  }).sort((a, b) => (a.category || '').localeCompare(b.category || '') || a.name.localeCompare(b.name));
  if (!list.length) return emptyState(db.getAll('clothingTypes').length ? { iconName: 'search', title: t('No matching clothing types') } : { iconName: 'shirt', title: t('No clothing types'), text: t('Add the garments and services you offer with their base prices.'), action: `<button class="btn btn-primary" data-action="new">${icon('plus', 18)}<span>${t('Add Clothing Type')}</span></button>` });
  return `<div class="cat-grid">${list.map((c) => {
    const tpl = db.getById('measurementTemplates', c.templateId);
    const used = clothingUsage(c.id);
    return `<div class="card cat-card ${c.status === 'archived' ? 'archived' : ''}">
      <div class="row-between"><div style="min-width:0"><div class="cell-title">${esc(td(c.name))}</div><div class="cell-sub">${esc(c.category ? td(c.category) : t('General'))}</div></div>
        <div class="cat-price">${money(c.basePrice)}</div></div>
      ${c.description ? `<p class="sm muted" style="margin:0">${esc(td(c.description))}</p>` : ''}
      <div class="row">${badge(c.productionDays === 1 ? t('{n} day', { n: c.productionDays }) : t('{n} days', { n: c.productionDays }), 'info')}${tpl ? badge(td(tpl.name), 'violet') : badge(t('No template'), 'muted')}${c.defaultFabric ? badge(td(c.defaultFabric), 'neutral') : ''}${c.status === 'archived' ? badge(t('Archived'), 'muted') : ''}</div>
      <div class="cell-sub">${used ? t('Used in {n} order(s)', { n: used }) : t('Not used in orders yet')}</div>
      <div class="row mt-2">
        <button class="btn btn-sm btn-secondary" data-edit="${c.id}">${icon('pencil', 16)}<span>${t('Edit')}</span></button>
        ${c.status === 'archived' ? `<button class="btn btn-sm btn-ghost" data-restore="${c.id}">${icon('archive-restore', 16)}<span>${t('Restore')}</span></button>` : `<button class="btn btn-sm btn-ghost" data-archive="${c.id}">${icon('archive', 16)}<span>${t('Archive')}</span></button>`}
        <button class="btn btn-sm btn-ghost text-danger" data-del="${c.id}" aria-label="${t('Delete {name}', { name: esc(td(c.name)) })}">${icon('trash-2', 16)}</button>
      </div></div>`;
  }).join('')}</div>`;
}

function chargesBody() {
  const charges = db.getSettings().charges || [];
  return `<div class="card card-pad" style="max-width:720px">
    <p class="muted sm mb-4">${t('Preset additional charges appear as quick-add buttons on the order form. Amounts can still be changed per order, and existing orders keep the amount they were charged.')}</p>
    <form id="charges-form" class="form">
      <div id="charge-rows">${charges.map((c) => `<div class="charge-row mb-2" data-id="${c.id}"><input data-n value="${esc(c.name)}" placeholder="${t('Charge name')}" aria-label="${t('Charge name')}"><div class="input-affix"><span>${esc(db.getSettings().currency.symbol)}</span><input data-a type="number" min="0" step="0.01" value="${c.amount}" aria-label="${t('Amount')}"></div><button type="button" class="icon-btn sm danger" data-rm aria-label="${t('Remove')}">${icon('trash-2', 16)}</button></div>`).join('')}</div>
      <div class="row"><button type="button" class="btn btn-soft btn-sm" id="add-charge">${icon('plus', 16)}<span>${t('Add charge')}</span></button><span class="grow"></span><button type="submit" class="btn btn-primary">${icon('save', 18)}<span>${t('Save Charges')}</span></button></div>
    </form></div>`;
}

export async function render(el, { refresh }) {
  const cats = categories();
  el.innerHTML = `
    ${pageHeader({
      title: t('Clothing Catalog'), subtitle: t('Clothing types, prices, production time and measurement templates'),
      actions: state.tab === 'types' ? `<button class="btn btn-secondary" data-action="export">${icon('file-spreadsheet', 18)}<span>${t('Export CSV')}</span></button><a class="btn btn-secondary" href="#/backup?tab=csv">${icon('upload', 18)}<span>${t('Import')}</span></a><button class="btn btn-primary" data-action="new">${icon('plus', 18)}<span>${t('Add Clothing Type')}</span></button>` : '',
    })}
    <div class="tabs" role="tablist">
      <button class="tab ${state.tab === 'types' ? 'active' : ''}" data-tab="types" role="tab">${t('Clothing Types')} <span class="count">${db.getAll('clothingTypes').length}</span></button>
      <button class="tab ${state.tab === 'charges' ? 'active' : ''}" data-tab="charges" role="tab">${t('Additional Charges')} <span class="count">${(db.getSettings().charges || []).length}</span></button>
    </div>
    ${state.tab === 'types' ? `
      <div class="toolbar">
        <div class="search-box">${icon('search', 18)}<input type="search" id="ct-q" placeholder="${t('Search clothing types')}" value="${esc(state.q)}" aria-label="${t('Search clothing types')}"></div>
        <select id="ct-cat" aria-label="${t('Category')}">${options([{ value: '', label: t('All categories') }, ...cats.map((c) => (typeof c === 'string' ? { value: c, label: td(c) } : { ...c, label: td(c.label) }))], state.cat)}</select>
        <select id="ct-status" aria-label="${t('Status')}">${options([{ value: 'active', label: t('Active') }, { value: 'archived', label: t('Archived') }, { value: 'all', label: t('All') }], state.status)}</select>
      </div>
      <div id="ct-body">${typesBody()}</div>` : chargesBody()}`;

  const bodyEl = el.querySelector('#ct-body');
  el.querySelector('#ct-q')?.addEventListener('input', debounce((e) => { state.q = e.target.value; bodyEl.innerHTML = typesBody(); }, 150));
  el.querySelector('#ct-cat')?.addEventListener('change', (e) => { state.cat = e.target.value; bodyEl.innerHTML = typesBody(); });
  el.querySelector('#ct-status')?.addEventListener('change', (e) => { state.status = e.target.value; bodyEl.innerHTML = typesBody(); });

  const chargeForm = el.querySelector('#charges-form');
  if (chargeForm) {
    const rows = el.querySelector('#charge-rows');
    el.querySelector('#add-charge').onclick = () => {
      rows.insertAdjacentHTML('beforeend', `<div class="charge-row mb-2" data-id="${uuid()}"><input data-n placeholder="${t('Charge name')}" aria-label="${t('Charge name')}"><div class="input-affix"><span>${esc(db.getSettings().currency.symbol)}</span><input data-a type="number" min="0" step="0.01" value="0" aria-label="${t('Amount')}"></div><button type="button" class="icon-btn sm danger" data-rm aria-label="${t('Remove')}">${icon('trash-2', 16)}</button></div>`);
      rows.lastElementChild.querySelector('[data-n]').focus();
    };
    rows.addEventListener('click', (e) => { if (e.target.closest('[data-rm]')) e.target.closest('.charge-row').remove(); });
    chargeForm.onsubmit = (e) => {
      e.preventDefault();
      const charges = [...rows.querySelectorAll('.charge-row')].map((r) => ({ id: r.dataset.id, name: r.querySelector('[data-n]').value.trim(), amount: round2(r.querySelector('[data-a]').value) })).filter((c) => c.name);
      if (charges.some((c) => c.amount < 0)) { handleError(new Error(t('Charge amounts cannot be negative.'))); return; }
      try { db.updateSettings({ charges }); toast(t('Additional charges saved')); } catch (err) { handleError(err); }
    };
  }

  el.addEventListener('click', async (e) => {
    const tb = e.target.closest('[data-tab]');
    if (tb) { state.tab = tb.dataset.tab; refresh(); return; }
    const a = e.target.closest('[data-action]');
    if (a?.dataset.action === 'new') return openClothingForm();
    if (a?.dataset.action === 'export') { const n = exportCSV('clothingTypes'); toast(t('Exported {n} clothing types', { n })); return; }
    const ed = e.target.closest('[data-edit]');
    if (ed) return openClothingForm(ed.dataset.edit);
    const ar = e.target.closest('[data-archive]');
    if (ar) { try { db.archive('clothingTypes', ar.dataset.archive); toast(t('Clothing type archived — hidden from new orders')); } catch (err) { handleError(err); } return; }
    const rs = e.target.closest('[data-restore]');
    if (rs) { try { db.restore('clothingTypes', rs.dataset.restore); toast(t('Clothing type restored')); } catch (err) { handleError(err); } return; }
    const del = e.target.closest('[data-del]');
    if (del) {
      const c = db.getById('clothingTypes', del.dataset.del);
      const used = clothingUsage(c.id);
      if (used) {
        if (await confirmDialog({ title: t('Cannot delete'), message: t('{name} is used in {n} order(s). Archive it instead? Archived types are hidden from new orders; existing orders are unaffected.', { name: td(c.name), n: used }), confirmText: t('Archive') })) {
          try { db.archive('clothingTypes', c.id); toast(t('Archived')); } catch (err) { handleError(err); }
        }
        return;
      }
      if (await confirmDialog({ title: t('Delete clothing type?'), message: t('Delete {name}? This cannot be undone.', { name: td(c.name) }), confirmText: t('Delete'), tone: 'danger' })) {
        try { deleteClothingType(c.id); toast(t('Clothing type deleted')); } catch (err) { handleError(err); }
      }
    }
  });
}
