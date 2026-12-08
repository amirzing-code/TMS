// Internal record IDs are UUID v4. Human-readable sequential numbers
// (orders, invoices, receipts, customer codes) are issued by the storage service.

export function uuid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Short random key for template fields etc. */
export function shortId(len = 8) {
  return uuid().replace(/-/g, '').slice(0, len);
}

/**
 * Build a document number from a prefix, year and sequence.
 * format 'year'  -> ORD-2026-0001
 * format 'plain' -> ORD-00001
 */
export function formatNumber(prefix, seq, year, format = 'year') {
  if (format === 'plain') return `${prefix}-${String(seq).padStart(5, '0')}`;
  return `${prefix}-${year}-${String(seq).padStart(4, '0')}`;
}

export function slugKey(label = '') {
  return String(label).toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || shortId(6);
}
