// Accessible searchable picker (combobox) — works well on touch screens, unlike <datalist>.
import { esc } from '../utils/format.js';
import { icon } from '../utils/icons.js';
import * as db from '../services/storage.js';
import { searchCustomers } from '../services/customer.js';
import { t } from '../i18n/i18n.js';

/**
 * HTML for a combobox. The selected value is stored in a hidden input named `name`.
 */
export function comboHTML({ name, value = '', label = '', placeholder = t('Search…'), required = false }) {
  const id = 'cb-' + Math.random().toString(36).slice(2, 8);
  return `<div class="field combo" data-combo="${esc(name)}">
    ${label ? `<label class="label" for="${id}">${esc(label)}${required ? ' <span class="req">*</span>' : ''}</label>` : ''}
    <div class="combo-box">
      ${icon('search', 18, 'combo-ic')}
      <input id="${id}" type="text" class="combo-input" autocomplete="off" placeholder="${esc(placeholder)}" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="${id}-list">
      <button type="button" class="combo-clear icon-btn sm" aria-label="${t('Clear selection')}" hidden>${icon('x', 16)}</button>
    </div>
    <input type="hidden" name="${esc(name)}" value="${esc(value)}">
    <ul class="combo-list" id="${id}-list" role="listbox" hidden></ul>
  </div>`;
}

/**
 * Bind behaviour to a combobox rendered by comboHTML.
 * source(q) => [{ value, label, sub }]; labelFor(value) => text for an existing value.
 */
export function bindCombo(root, name, { source, labelFor, onSelect, footer }) {
  const wrap = root.querySelector(`[data-combo="${name}"]`);
  const input = wrap.querySelector('.combo-input');
  const hidden = wrap.querySelector(`input[type=hidden]`);
  const list = wrap.querySelector('.combo-list');
  const clear = wrap.querySelector('.combo-clear');
  let items = [], active = -1;

  const setDisplay = () => {
    input.value = hidden.value ? (labelFor(hidden.value) || '') : '';
    clear.hidden = !hidden.value;
    wrap.classList.toggle('has-value', !!hidden.value);
  };
  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); };
  const render = () => {
    items = source(input.value === (labelFor(hidden.value) || null) ? '' : input.value).slice(0, 30);
    active = items.length ? 0 : -1;
    list.innerHTML = items.map((it, i) => `<li role="option" data-i="${i}" class="${i === active ? 'active' : ''}" aria-selected="${i === active}"><span class="combo-label">${esc(it.label)}</span>${it.sub ? `<span class="combo-sub">${esc(it.sub)}</span>` : ''}</li>`).join('')
      || `<li class="combo-empty">${t('No matches')}</li>`;
    if (footer) list.insertAdjacentHTML('beforeend', `<li class="combo-footer">${footer}</li>`);
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  };
  const choose = (i) => {
    const it = items[i];
    if (!it) return;
    hidden.value = it.value;
    setDisplay();
    close();
    hidden.dispatchEvent(new Event('change', { bubbles: true }));
    onSelect && onSelect(it.value);
  };

  input.addEventListener('focus', () => { input.select(); render(); });
  input.addEventListener('input', render);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (list.hidden) render();
      active = Math.max(0, Math.min(items.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)));
      list.querySelectorAll('[data-i]').forEach((li, i) => { li.classList.toggle('active', i === active); li.setAttribute('aria-selected', i === active); if (i === active) li.scrollIntoView({ block: 'nearest' }); });
    } else if (e.key === 'Enter') {
      if (!list.hidden && active >= 0) { e.preventDefault(); choose(active); }
    } else if (e.key === 'Escape') {
      if (!list.hidden) { e.stopPropagation(); close(); setDisplay(); }
    }
  });
  input.addEventListener('blur', () => setTimeout(() => { close(); setDisplay(); }, 150));
  list.addEventListener('mousedown', (e) => {
    const li = e.target.closest('[data-i]');
    if (li) { e.preventDefault(); choose(+li.dataset.i); }
  });
  clear.addEventListener('click', () => {
    hidden.value = '';
    setDisplay();
    hidden.dispatchEvent(new Event('change', { bubbles: true }));
    onSelect && onSelect('');
    input.focus();
  });
  setDisplay();
  return {
    set(v) { hidden.value = v || ''; setDisplay(); },
    get: () => hidden.value,
    input,
  };
}

/** Customer combobox source helpers. */
export const customerSource = (q) => searchCustomers(q).sort((a, b) => a.name.localeCompare(b.name)).map((c) => ({ value: c.id, label: c.name, sub: [c.code, c.phone].filter(Boolean).join(' · ') }));
export const customerLabel = (id) => { const c = db.getById('customers', id); return c ? `${c.name}${c.phone ? ` (${c.phone})` : ''}` : ''; };
