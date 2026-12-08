import * as db from '../services/storage.js';
import { pageHeader, emptyState, badge, confirmDialog, toast, handleError, options } from '../components/ui.js';
import { openClothingForm } from '../components/forms.js';
import { icon } from '../utils/icons.js';
import { esc, money, round2 } from '../utils/format.js';
import { debounce } from '../utils/dom.js';
import { categories, deleteClothingType, clothingUsage } from '../services/catalog.js';
import { exportCSV } from '../services/import-export.js';
import { uuid } from '../utils/id-generator.js';

const state = { tab: 'types', q: '', cat: '', status: 'active' };

function typesBody() {
  const s = state.q.trim().toLowerCase();
  const list = db.getAll('clothingTypes').filter((c) => {
    if (state.status !== 'all' && (c.status || 'active') !== state.status) return false;
    if (state.cat && c.category !== state.cat) return false;
    return !s || c.name.toLowerCase().includes(s) || (c.description || '').toLowerCase().includes(s) || (c.category || '').toLowerCase().includes(s);
  }).sort((a, b) => (a.category || '').localeCompare(b.category || '') || a.name.localeCompare(b.name));
  if (!list.length) return emptyState(db.getAll('clothingTypes').length ? { iconName: 'search', title: 'No matching clothing types' } : { iconName: 'shirt', title: 'No clothing types', text: 'Add the garments and services you offer with their base prices.', action: `<button class="btn btn-primary" data-action="new">${icon('plus', 18)}<span>Add Clothing Type</span></button>` });
  return `<div class="cat-grid">${list.map((c) => {
    const tpl = db.getById('measurementTemplates', c.templateId);
    const used = clothingUsage(c.id);
    return `<div class="card cat-card ${c.status === 'archived' ? 'archived' : ''}">
      <div class="row-between"><div style="min-width:0"><div class="cell-title">${esc(c.name)}</div><div class="cell-sub">${esc(c.category || 'General')}</div></div>
        <div class="cat-price">${money(c.basePrice)}</div></div>
      ${c.description ? `<p class="sm muted" style="margin:0">${esc(c.description)}</p>` : ''}
      <div class="row">${badge(`${c.productionDays} day${c.productionDays === 1 ? '' : 's'}`, 'info')}${tpl ? badge(tpl.name, 'violet') : badge('No template', 'muted')}${c.defaultFabric ? badge(c.defaultFabric, 'neutral') : ''}${c.status === 'archived' ? badge('Archived', 'muted') : ''}</div>
      <div class="cell-sub">${used ? `Used in ${used} order(s)` : 'Not used in orders yet'}</div>
      <div class="row mt-2">
        <button class="btn btn-sm btn-secondary" data-edit="${c.id}">${icon('pencil', 16)}<span>Edit</span></button>
        ${c.status === 'archived' ? `<button class="btn btn-sm btn-ghost" data-restore="${c.id}">${icon('archive-restore', 16)}<span>Restore</span></button>` : `<button class="btn btn-sm btn-ghost" data-archive="${c.id}">${icon('archive', 16)}<span>Archive</span></button>`}
        <button class="btn btn-sm btn-ghost text-danger" data-del="${c.id}" aria-label="Delete ${esc(c.name)}">${icon('trash-2', 16)}</button>
      </div></div>`;
  }).join('')}</div>`;
}

function chargesBody() {
  const charges = db.getSettings().charges || [];
  return `<div class="card card-pad" style="max-width:720px">
    <p class="muted sm mb-4">Preset additional charges appear as quick-add buttons on the order form. Amounts can still be changed per order, and existing orders keep the amount they were charged.</p>
    <form id="charges-form" class="form">
      <div id="charge-rows">${charges.map((c) => `<div class="charge-row mb-2" data-id="${c.id}"><input data-n value="${esc(c.name)}" placeholder="Charge name" aria-label="Charge name"><div class="input-affix"><span>${esc(db.getSettings().currency.symbol)}</span><input data-a type="number" min="0" step="0.01" value="${c.amount}" aria-label="Amount"></div><button type="button" class="icon-btn sm danger" data-rm aria-label="Remove">${icon('trash-2', 16)}</button></div>`).join('')}</div>
      <div class="row"><button type="button" class="btn btn-soft btn-sm" id="add-charge">${icon('plus', 16)}<span>Add charge</span></button><span class="grow"></span><button type="submit" class="btn btn-primary">${icon('save', 18)}<span>Save Charges</span></button></div>
    </form></div>`;
}

export async function render(el, { refresh }) {
  const cats = categories();
  el.innerHTML = `
    ${pageHeader({
      title: 'Clothing Catalog', subtitle: 'Clothing types, prices, production time and measurement templates',
      actions: state.tab === 'types' ? `<button class="btn btn-secondary" data-action="export">${icon('file-spreadsheet', 18)}<span>Export CSV</span></button><a class="btn btn-secondary" href="#/backup?tab=csv">${icon('upload', 18)}<span>Import</span></a><button class="btn btn-primary" data-action="new">${icon('plus', 18)}<span>Add Clothing Type</span></button>` : '',
    })}
    <div class="tabs" role="tablist">
      <button class="tab ${state.tab === 'types' ? 'active' : ''}" data-tab="types" role="tab">Clothing Types <span class="count">${db.getAll('clothingTypes').length}</span></button>
      <button class="tab ${state.tab === 'charges' ? 'active' : ''}" data-tab="charges" role="tab">Additional Charges <span class="count">${(db.getSettings().charges || []).length}</span></button>
    </div>
    ${state.tab === 'types' ? `
      <div class="toolbar">
        <div class="search-box">${icon('search', 18)}<input type="search" id="ct-q" placeholder="Search clothing types" value="${esc(state.q)}" aria-label="Search clothing types"></div>
        <select id="ct-cat" aria-label="Category">${options([{ value: '', label: 'All categories' }, ...cats], state.cat)}</select>
        <select id="ct-status" aria-label="Status">${options([{ value: 'active', label: 'Active' }, { value: 'archived', label: 'Archived' }, { value: 'all', label: 'All' }], state.status)}</select>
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
      rows.insertAdjacentHTML('beforeend', `<div class="charge-row mb-2" data-id="${uuid()}"><input data-n placeholder="Charge name" aria-label="Charge name"><div class="input-affix"><span>${esc(db.getSettings().currency.symbol)}</span><input data-a type="number" min="0" step="0.01" value="0" aria-label="Amount"></div><button type="button" class="icon-btn sm danger" data-rm aria-label="Remove">${icon('trash-2', 16)}</button></div>`);
      rows.lastElementChild.querySelector('[data-n]').focus();
    };
    rows.addEventListener('click', (e) => { if (e.target.closest('[data-rm]')) e.target.closest('.charge-row').remove(); });
    chargeForm.onsubmit = (e) => {
      e.preventDefault();
      const charges = [...rows.querySelectorAll('.charge-row')].map((r) => ({ id: r.dataset.id, name: r.querySelector('[data-n]').value.trim(), amount: round2(r.querySelector('[data-a]').value) })).filter((c) => c.name);
      if (charges.some((c) => c.amount < 0)) { handleError(new Error('Charge amounts cannot be negative.')); return; }
      try { db.updateSettings({ charges }); toast('Additional charges saved'); } catch (err) { handleError(err); }
    };
  }

  el.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-tab]');
    if (t) { state.tab = t.dataset.tab; refresh(); return; }
    const a = e.target.closest('[data-action]');
    if (a?.dataset.action === 'new') return openClothingForm();
    if (a?.dataset.action === 'export') { const n = exportCSV('clothingTypes'); toast(`Exported ${n} clothing types`); return; }
    const ed = e.target.closest('[data-edit]');
    if (ed) return openClothingForm(ed.dataset.edit);
    const ar = e.target.closest('[data-archive]');
    if (ar) { try { db.archive('clothingTypes', ar.dataset.archive); toast('Clothing type archived — hidden from new orders'); } catch (err) { handleError(err); } return; }
    const rs = e.target.closest('[data-restore]');
    if (rs) { try { db.restore('clothingTypes', rs.dataset.restore); toast('Clothing type restored'); } catch (err) { handleError(err); } return; }
    const del = e.target.closest('[data-del]');
    if (del) {
      const c = db.getById('clothingTypes', del.dataset.del);
      const used = clothingUsage(c.id);
      if (used) {
        if (await confirmDialog({ title: 'Cannot delete', message: `${c.name} is used in ${used} order(s). Archive it instead? Archived types are hidden from new orders; existing orders are unaffected.`, confirmText: 'Archive' })) {
          try { db.archive('clothingTypes', c.id); toast('Archived'); } catch (err) { handleError(err); }
        }
        return;
      }
      if (await confirmDialog({ title: 'Delete clothing type?', message: `Delete ${c.name}? This cannot be undone.`, confirmText: 'Delete', tone: 'danger' })) {
        try { deleteClothingType(c.id); toast('Clothing type deleted'); } catch (err) { handleError(err); }
      }
    }
  });
}
