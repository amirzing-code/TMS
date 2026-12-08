// Shared UI primitives: toasts, modals/bottom-sheets, confirm dialogs, badges, empty states.
import { t } from '../i18n/i18n.js';
import { icon } from '../utils/icons.js';
import { esc } from '../utils/format.js';
import { ValidationError } from '../utils/validation.js';
import { StorageFullError } from '../services/storage.js';

// ---------------- Toasts ----------------

export function toast(message, { type = 'success', duration = 3500, action = null } = {}) {
  const root = document.getElementById('toast-root');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  const ic = { success: 'circle-check', error: 'circle-x', warning: 'triangle-alert', info: 'info' }[type] || 'info';
  el.innerHTML = `${icon(ic, 18)}<span class="toast-msg">${esc(message)}</span>${action ? `<button class="toast-action" type="button">${esc(action.label)}</button>` : ''}<button class="toast-close" type="button" aria-label="${t('Dismiss')}">${icon('x', 16)}</button>`;
  root.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  const close = () => { el.classList.remove('show'); setTimeout(() => el.remove(), 250); };
  el.querySelector('.toast-close').onclick = close;
  if (action) el.querySelector('.toast-action').onclick = () => { action.onClick(); close(); };
  if (duration) setTimeout(close, type === 'error' ? Math.max(duration, 6000) : duration);
  return close;
}

// ---------------- Modals ----------------

const stack = [];

/**
 * Open a modal dialog (rendered as a bottom sheet on small screens).
 * @returns {{ el: HTMLElement, close: Function }}
 */
export function openModal({ title = '', body = '', footer = '', size = 'md', onMount, onClose, dismissable = true, className = '' }) {
  const root = document.getElementById('modal-root');
  const prevFocus = document.activeElement;
  const wrap = document.createElement('div');
  wrap.className = `modal-backdrop ${className}`;
  const titleId = 'mt-' + Math.random().toString(36).slice(2, 8);
  wrap.innerHTML = `
    <div class="modal modal-${size}" role="dialog" aria-modal="true" aria-labelledby="${titleId}">
      <div class="modal-handle" aria-hidden="true"></div>
      <header class="modal-header">
        <h2 id="${titleId}" class="modal-title">${title}</h2>
        ${dismissable ? `<button type="button" class="icon-btn modal-x" aria-label="${t('Close')}">${icon('x', 20)}</button>` : ''}
      </header>
      <div class="modal-body">${body}</div>
      ${footer ? `<footer class="modal-footer">${footer}</footer>` : ''}
    </div>`;
  root.appendChild(wrap);
  document.body.classList.add('modal-open');
  requestAnimationFrame(() => wrap.classList.add('show'));

  let closed = false;
  const close = (result) => {
    if (closed) return;
    closed = true;
    wrap.classList.remove('show');
    const i = stack.indexOf(entry);
    if (i >= 0) stack.splice(i, 1);
    setTimeout(() => {
      wrap.remove();
      if (!stack.length) document.body.classList.remove('modal-open');
    }, 200);
    if (prevFocus && prevFocus.focus) prevFocus.focus();
    onClose && onClose(result);
  };
  const entry = { close, wrap, dismissable };
  stack.push(entry);

  const modal = wrap.querySelector('.modal');
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap && dismissable) close(); });
  wrap.querySelector('.modal-x')?.addEventListener('click', () => close());
  wrap.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => close()));
  // Basic focus trap
  modal.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const f = [...modal.querySelectorAll('button:not([disabled]), [href], input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter((x) => x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  onMount && onMount(modal, close);
  setTimeout(() => {
    const target = modal.querySelector('[autofocus]') || (window.matchMedia('(pointer:fine)').matches && modal.querySelector('.modal-body input:not([type=hidden]):not([type=checkbox]):not([readonly]), .modal-body select, .modal-body textarea')) || modal.querySelector('.modal-x') || modal;
    target?.focus?.();
  }, 60);
  return { el: modal, close };
}

export function closeTopModal() {
  const top = stack[stack.length - 1];
  if (top && top.dismissable) { top.close(); return true; }
  return false;
}

export const hasOpenModal = () => stack.length > 0;

/** Close every open modal (used when navigating to another page). */
export function closeAllModals() {
  for (const m of [...stack].reverse()) m.close();
}

/** Promise-based confirmation dialog. */
export function confirmDialog({ title = t('Are you sure?'), message = '', confirmText = t('Confirm'), cancelText = t('Cancel'), tone = 'primary', details = '' } = {}) {
  return new Promise((resolve) => {
    let result = false;
    openModal({
      title: esc(title), size: 'sm', className: 'confirm',
      body: `<p class="confirm-msg">${esc(message)}</p>${details}`,
      footer: `<button type="button" class="btn btn-ghost" data-close>${esc(cancelText)}</button>
               <button type="button" class="btn btn-${tone === 'danger' ? 'danger' : 'primary'}" data-ok autofocus>${esc(confirmText)}</button>`,
      onMount(el, close) { el.querySelector('[data-ok]').onclick = () => { result = true; close(); }; },
      onClose: () => resolve(result),
    });
  });
}

/** Ask for a short text (e.g. status note). Resolves to string or null when cancelled. */
export function promptDialog({ title, label, placeholder = '', confirmText = t('Save'), multiline = true, value = '', required = false }) {
  return new Promise((resolve) => {
    let result = null;
    openModal({
      title: esc(title), size: 'sm',
      body: `<form class="form" id="pd-form"><label class="field"><span class="label">${esc(label)}</span>
        ${multiline ? `<textarea name="v" rows="3" placeholder="${esc(placeholder)}" ${required ? 'required' : ''}>${esc(value)}</textarea>` : `<input name="v" placeholder="${esc(placeholder)}" value="${esc(value)}" ${required ? 'required' : ''}>`}
        </label></form>`,
      footer: `<button type="button" class="btn btn-ghost" data-close>${t('Cancel')}</button><button type="submit" form="pd-form" class="btn btn-primary">${esc(confirmText)}</button>`,
      onMount(el, close) {
        el.querySelector('form').onsubmit = (e) => { e.preventDefault(); result = el.querySelector('[name=v]').value.trim(); close(); };
      },
      onClose: () => resolve(result),
    });
  });
}

/** Mobile-style action sheet (also used on desktop as a small menu dialog). */
export function actionSheet(title, actions) {
  return new Promise((resolve) => {
    let picked = null;
    openModal({
      title: esc(title), size: 'sm', className: 'sheet',
      body: `<div class="action-list">${actions.map((a, i) => `<button type="button" class="action-item ${a.tone === 'danger' ? 'danger' : ''}" data-i="${i}">${icon(a.icon || 'chevron-right', 20)}<span>${esc(a.label)}</span></button>`).join('')}</div>`,
      onMount(el, close) {
        el.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => { picked = actions[+b.dataset.i]; close(); }));
      },
      onClose: () => { resolve(picked); picked?.onClick?.(); },
    });
  });
}

// ---------------- Errors ----------------

/** Show any error in a user-friendly way. Returns true for validation errors. */
export function handleError(err, form = null) {
  if (err instanceof ValidationError) {
    if (form) showFormErrors(form, err.errors);
    toast(err.errors[0]?.message || t('Please check the form.'), { type: 'error' });
    return true;
  }
  if (err instanceof StorageFullError) {
    openModal({
      title: t('Storage is full'), size: 'sm',
      body: `<div class="callout callout-danger">${icon('triangle-alert', 20)}<div><p>${esc(err.message)}</p><p class="muted">${t('Nothing was deleted. Your existing records are safe.')}</p></div></div>`,
      footer: `<button class="btn btn-ghost" data-close>${t('Close')}</button><a class="btn btn-primary" href="#/backup" data-close>${t('Go to Backup')}</a>`,
    });
    return false;
  }
  // Only unexpected programming errors are logged; business-rule messages are just shown.
  if (!(err instanceof Error) || ['TypeError', 'ReferenceError', 'SyntaxError', 'RangeError'].includes(err.name)) console.error(err);
  toast(err?.message || t('Something went wrong.'), { type: 'error' });
  return false;
}

export function clearFormErrors(form) {
  form.querySelectorAll('.invalid').forEach((x) => x.classList.remove('invalid'));
  form.querySelectorAll('.field-error').forEach((x) => x.remove());
  form.querySelector('.form-errors')?.remove();
}

export function showFormErrors(form, errors) {
  clearFormErrors(form);
  const general = [];
  for (const e of errors) {
    const input = e.field && form.querySelector(`[name="${e.field}"]`);
    if (input) {
      input.classList.add('invalid');
      input.setAttribute('aria-invalid', 'true');
      const msg = document.createElement('span');
      msg.className = 'field-error';
      msg.textContent = e.message;
      (input.closest('.field') || input.parentElement).appendChild(msg);
    } else general.push(e.message);
  }
  if (general.length) {
    const box = document.createElement('div');
    box.className = 'form-errors callout callout-danger';
    box.setAttribute('role', 'alert');
    box.innerHTML = `${icon('circle-alert', 18)}<ul>${general.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`;
    form.prepend(box);
  }
  const first = form.querySelector('.invalid') || form.querySelector('.form-errors');
  first?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  if (first?.focus && first.matches('input,select,textarea')) first.focus({ preventScroll: true });
}

// ---------------- Small render helpers ----------------

export const badge = (text, tone = 'neutral', extra = '') => `<span class="badge badge-${tone} ${extra}">${esc(text)}</span>`;

export function emptyState({ iconName = 'inbox', title, text = '', action = '' }) {
  return `<div class="empty">
    <div class="empty-icon">${icon(iconName, 28)}</div>
    <h3>${esc(title)}</h3>
    ${text ? `<p>${esc(text)}</p>` : ''}
    ${action}
  </div>`;
}

export function skeleton(rows = 4) {
  return `<div class="skeleton-list">${Array.from({ length: rows }, () => '<div class="skeleton"></div>').join('')}</div>`;
}

export function pageHeader({ title, subtitle = '', actions = '', back = '' }) {
  return `<div class="page-header">
    <div class="page-heading">
      ${back ? `<a href="${back}" class="icon-btn back-btn" aria-label="${t('Back')}">${icon('arrow-left', 20)}</a>` : ''}
      <div><h1>${title}</h1>${subtitle ? `<p class="subtitle">${subtitle}</p>` : ''}</div>
    </div>
    ${actions ? `<div class="page-actions">${actions}</div>` : ''}
  </div>`;
}

export function statCard({ label, value, iconName, tone = 'primary', href = '', hint = '' }) {
  const tag = href ? 'a' : 'div';
  return `<${tag} class="stat-card" ${href ? `href="${href}"` : ''}>
    <div class="stat-icon tone-${tone}">${icon(iconName, 20)}</div>
    <div class="stat-body"><div class="stat-label">${esc(label)}</div><div class="stat-value">${value}</div>${hint ? `<div class="stat-hint">${hint}</div>` : ''}</div>
  </${tag}>`;
}

/** Options HTML for a <select>. items: [{value,label}] or strings. */
export function options(items, selected = '', placeholder = '') {
  const ph = placeholder ? `<option value="">${esc(placeholder)}</option>` : '';
  return ph + items.map((it) => {
    const v = typeof it === 'string' ? it : it.value;
    const l = typeof it === 'string' ? it : it.label;
    return `<option value="${esc(v)}" ${String(v) === String(selected) ? 'selected' : ''}>${esc(l)}</option>`;
  }).join('');
}

/** "Load more" pagination state helper. */
export function paginate(list, shown) {
  return { items: list.slice(0, shown), more: Math.max(0, list.length - shown), total: list.length };
}

export function moreButton(more) {
  return more > 0 ? `<div class="load-more"><button type="button" class="btn btn-ghost" data-action="more">${t('Show more ({n} remaining)', { n: more })}</button></div>` : '';
}
