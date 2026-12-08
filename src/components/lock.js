// Full-screen PIN lock overlay.
import { verifyPin, pinEnabled } from '../services/pin.js';
import * as db from '../services/storage.js';
import { icon } from '../utils/icons.js';
import { esc } from '../utils/format.js';
import { t, td } from '../i18n/i18n.js';

let locked = false;
let failures = 0;
let blockedUntil = 0;

export const isLocked = () => locked;

export function lock() {
  if (!pinEnabled() || locked) return;
  locked = true;
  const root = document.getElementById('lock-root');
  document.getElementById('app').setAttribute('aria-hidden', 'true');
  document.getElementById('app').inert = true;
  root.innerHTML = `<div class="lock-screen" role="dialog" aria-modal="true" aria-labelledby="lock-title">
    <form class="lock-card" id="lock-form" autocomplete="off">
      <div class="lock-icon">${icon('lock', 28)}</div>
      <h1 id="lock-title">${esc(td(db.getSettings().business.name) || 'Tailor MS')}</h1>
      <p class="muted">${t('Enter your PIN to unlock')}</p>
      <input id="lock-pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" aria-label="${t('PIN')}" autofocus>
      <p class="lock-err" id="lock-err" role="alert"></p>
      <button class="btn btn-primary btn-block" type="submit">${t('Unlock')}</button>
      <button class="btn btn-ghost btn-sm" type="button" id="lock-forgot">${t('Forgot PIN?')}</button>
      <div class="lock-forgot" id="lock-forgot-panel" hidden>
        <p class="muted sm">${t('A forgotten PIN cannot be recovered. The only option is to <strong>erase all data on this device</strong> and then restore your latest backup file (Backup &amp; Restore → Restore). Type <strong>ERASE</strong> to continue.')}</p>
        <input id="lock-erase" autocomplete="off" aria-label="${t('Type ERASE to confirm')}" placeholder="ERASE">
        <button class="btn btn-danger btn-block" type="button" id="lock-erase-btn">${t('Erase This Device')}</button>
      </div>
    </form></div>`;
  const input = root.querySelector('#lock-pin');
  const err = root.querySelector('#lock-err');
  setTimeout(() => input.focus(), 50);
  root.querySelector('#lock-forgot').addEventListener('click', () => {
    const p = root.querySelector('#lock-forgot-panel');
    p.hidden = !p.hidden;
    if (!p.hidden) root.querySelector('#lock-erase').focus();
  });
  root.querySelector('#lock-erase-btn').addEventListener('click', async () => {
    if (root.querySelector('#lock-erase').value.trim() !== 'ERASE') { err.textContent = t('Type ERASE to confirm.'); return; }
    // Local snapshots are deleted too, otherwise they would bypass the PIN.
    try {
      const { listSnapshots, deleteSnapshot } = await import('../services/idb.js');
      for (const s of await listSnapshots()) await deleteSnapshot(s.id);
    } catch { /* IndexedDB unavailable: nothing to delete */ }
    localStorage.removeItem(db.DB_KEY);
    location.hash = '#/dashboard';
    location.reload();
  });
  root.querySelector('#lock-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (Date.now() < blockedUntil) { err.textContent = t('Too many attempts. Try again in {n}s.', { n: Math.ceil((blockedUntil - Date.now()) / 1000) }); return; }
    if (await verifyPin(input.value)) { failures = 0; unlock(); return; }
    failures++;
    input.value = '';
    if (failures >= 5) { blockedUntil = Date.now() + 30000; failures = 0; err.textContent = t('Too many attempts. Please wait 30 seconds.'); }
    else err.textContent = t('Incorrect PIN.');
    root.querySelector('.lock-card').classList.remove('shake');
    void root.offsetWidth;
    root.querySelector('.lock-card').classList.add('shake');
  });
}

function unlock() {
  locked = false;
  document.getElementById('lock-root').innerHTML = '';
  const app = document.getElementById('app');
  app.removeAttribute('aria-hidden');
  app.inert = false;
}

/** Auto-lock after a period of inactivity, if configured. */
export function startAutoLock() {
  let last = Date.now();
  const bump = () => { last = Date.now(); };
  ['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach((ev) => window.addEventListener(ev, bump, { passive: true }));
  setInterval(() => {
    const mins = Number(db.getSettings().security.autoLockMinutes) || 0;
    if (mins > 0 && pinEnabled() && !locked && Date.now() - last > mins * 60000) lock();
  }, 15000);
  document.addEventListener('visibilitychange', () => {
    const mins = Number(db.getSettings().security.autoLockMinutes) || 0;
    if (document.visibilityState === 'visible' && mins > 0 && pinEnabled() && Date.now() - last > mins * 60000) lock();
  });
}
