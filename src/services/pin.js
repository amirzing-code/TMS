// Optional PIN lock. IMPORTANT: this is a convenience privacy screen only. Anyone with access to
// the browser's developer tools or storage can read the (unencrypted) data directly.
import * as db from './storage.js';
import { t } from '../i18n/i18n.js';

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomSalt() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export function pinEnabled() {
  const s = db.getSettings().security;
  return !!(s.pinEnabled && s.pinHash);
}

export async function setPin(pin, autoLockMinutes = 0) {
  if (!/^\d{4,8}$/.test(pin)) throw new Error(t('PIN must be 4 to 8 digits.'));
  const salt = randomSalt();
  const hash = await sha256(`${salt}:${pin}`);
  db.updateSettings({ security: { pinEnabled: true, pinHash: hash, pinSalt: salt, autoLockMinutes: Number(autoLockMinutes) || 0 } });
}

export function disablePin() {
  db.updateSettings({ security: { pinEnabled: false, pinHash: '', pinSalt: '' } });
}

export async function verifyPin(pin) {
  const s = db.getSettings().security;
  return (await sha256(`${s.pinSalt}:${pin}`)) === s.pinHash;
}
