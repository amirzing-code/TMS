import * as db from '../services/storage.js';
import { emptyState, toast, handleError, confirmDialog, actionSheet } from '../components/ui.js';
import { invoiceBadge } from '../components/badges.js';
import { openInvoiceForm, openPaymentForm } from '../components/forms.js';
import { docHTML, printDoc, exportPdf } from '../components/print.js';
import { invoiceDoc } from '../services/documents.js';
import { icon } from '../utils/icons.js';
import { esc, money, fmtDate, waLink } from '../utils/format.js';
import { invoiceFinance, paymentsForInvoice } from '../services/financial.js';
import { setInvoiceState, deleteInvoice, refreshInvoiceCustomer, refreshInvoiceFromOrder } from '../services/invoice.js';
import { methodLabel } from '../services/seed.js';
import { PAYMENT_TYPES } from '../services/payment.js';

export async function render(el, { params }) {
  const inv = db.getById('invoices', params.id);
  if (!inv) { el.innerHTML = emptyState({ iconName: 'file-text', title: 'Invoice not found', action: '<a class="btn btn-primary" href="#/invoices">Back to Invoices</a>' }); return; }
  const fin = invoiceFinance(inv);
  const pays = paymentsForInvoice(inv.id);
  const order = db.getById('orders', inv.orderId);
  const cust = db.getById('customers', inv.customerId);
  const cancelled = inv.state === 'cancelled';
  const phone = cust?.whatsapp || cust?.phone;
  const wa = waLink(phone, `Hello ${inv.customerSnapshot?.name || ''}, here is your invoice ${inv.number} from ${db.getSettings().business.name}: total ${money(inv.total)}, paid ${money(fin.paid)}, balance ${money(fin.balance)}. Thank you!`);
  const custChanged = cust && (cust.name !== inv.customerSnapshot?.name || (cust.phone || '') !== (inv.customerSnapshot?.phone || '') || (cust.address || '') !== (inv.customerSnapshot?.address || ''));

  el.innerHTML = `
    <div class="page-header">
      <div class="page-heading"><a href="#/invoices" class="icon-btn back-btn" aria-label="Back to invoices">${icon('arrow-left', 20)}</a>
        <div><h1>${esc(inv.number)}</h1><div class="row mt-2">${invoiceBadge(inv)}${order ? `<a class="badge badge-neutral" href="#/orders/${order.id}">${esc(order.number)}</a>` : ''}</div></div></div>
      <div class="page-actions">
        ${inv.state === 'draft' ? `<button class="btn btn-primary" data-action="issue">${icon('send', 18)}<span>Issue</span></button>` : ''}
        ${!cancelled && fin.balance > 0 && inv.state !== 'draft' ? `<button class="btn btn-primary" data-action="pay">${icon('wallet', 18)}<span>Record Payment</span></button>` : ''}
        <button class="btn btn-secondary" data-action="print">${icon('printer', 18)}<span>Print</span></button>
        <button class="btn btn-secondary" data-action="pdf">${icon('file-down', 18)}<span>PDF</span></button>
        <button class="btn btn-secondary btn-icon-only" data-action="more" aria-label="More actions">${icon('ellipsis', 18)}</button>
      </div>
    </div>
    ${custChanged ? `<div class="callout callout-neutral mb-4">${icon('info', 18)}<div><p>The customer's details have changed since this invoice was created. The invoice keeps the original details.</p><button class="btn btn-sm btn-secondary mt-2" data-action="refresh-cust">Use current customer details</button></div></div>` : ''}
    <div class="detail-layout">
      <div class="doc-preview">${docHTML(invoiceDoc(inv.id))}</div>
      <aside class="detail-side">
        <div class="card card-pad">
          <h2 class="card-title mb-2">Summary</h2>
          <div class="kv-row"><span>Subtotal</span><strong>${money(inv.subtotal)}</strong></div>
          ${inv.discount ? `<div class="kv-row"><span>Discount</span><strong>- ${money(inv.discount)}</strong></div>` : ''}
          ${inv.taxAmount ? `<div class="kv-row"><span>${esc(inv.taxLabel || 'Tax')} (${inv.taxRate}%)</span><strong>${money(inv.taxAmount)}</strong></div>` : ''}
          <div class="kv-row"><span>Total</span><strong>${money(inv.total)}</strong></div>
          <div class="kv-row"><span>Total paid</span><strong class="text-success">${money(fin.paid)}</strong></div>
          <div class="kv-row total"><span>Outstanding</span><strong class="${fin.balance > 0 ? 'text-danger' : ''}">${money(fin.balance)}</strong></div>
          ${fin.credit ? `<div class="kv-row"><span>Overpaid (credit)</span><strong class="text-warning">${money(fin.credit)}</strong></div>` : ''}
          ${wa ? `<a class="btn btn-whatsapp btn-block mt-4" href="${esc(wa)}" target="_blank" rel="noopener">${icon('message-circle', 18)}<span>Send summary via WhatsApp</span></a>` : ''}
        </div>
        <div class="card card-pad">
          <h2 class="card-title mb-2">Payments (${pays.length})</h2>
          ${pays.length ? pays.map((p) => `<a class="list-item" style="padding:8px 0" href="#/payments?view=${p.id}"><div class="list-main"><div class="list-title">${esc(p.number)}</div><div class="list-sub">${fmtDate(p.date)} · ${esc(methodLabel(p.method))} · ${esc(PAYMENT_TYPES[p.type] || '')}</div></div><strong class="text-success">${money(p.amount)}</strong></a>`).join('') : '<p class="muted sm">No payments recorded.</p>'}
        </div>
      </aside>
    </div>`;

  el.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-action]');
    if (!a) return;
    try {
      switch (a.dataset.action) {
        case 'issue': setInvoiceState(inv.id, 'issued'); toast('Invoice issued'); break;
        case 'pay': openPaymentForm({ invoiceId: inv.id }); break;
        case 'print': printDoc(invoiceDoc(inv.id)); break;
        case 'pdf': exportPdf(invoiceDoc(inv.id)); break;
        case 'refresh-cust': refreshInvoiceCustomer(inv.id); toast('Customer details updated on invoice'); break;
        case 'more':
          actionSheet(inv.number, [
            ...(!cancelled ? [{ label: 'Edit invoice', icon: 'pencil', onClick: () => openInvoiceForm(inv.id) }] : []),
            ...(order && !cancelled ? [{ label: 'Update lines from order', icon: 'refresh-cw', onClick: async () => { if (await confirmDialog({ title: 'Update from order?', message: `Replace the invoice lines with the current items of ${order.number}?`, confirmText: 'Update' })) { try { refreshInvoiceFromOrder(inv.id); toast('Invoice updated'); } catch (err) { handleError(err); } } } }] : []),
            ...(inv.state === 'issued' && !pays.length ? [{ label: 'Set back to draft', icon: 'rotate-ccw', onClick: () => { try { setInvoiceState(inv.id, 'draft'); toast('Invoice set to draft'); } catch (err) { handleError(err); } } }] : []),
            ...(!cancelled ? [{ label: 'Cancel invoice', icon: 'circle-x', tone: 'danger', onClick: async () => {
              if (pays.length) { handleError(new Error('This invoice has payments. Delete its payments first if it should be cancelled.')); return; }
              if (await confirmDialog({ title: 'Cancel invoice?', message: `${inv.number} will be marked as cancelled and excluded from outstanding balances.`, confirmText: 'Cancel invoice', tone: 'danger' })) { try { setInvoiceState(inv.id, 'cancelled'); toast('Invoice cancelled'); } catch (err) { handleError(err); } }
            } }] : [{ label: 'Restore as issued', icon: 'rotate-ccw', onClick: () => { try { setInvoiceState(inv.id, 'issued'); toast('Invoice restored'); } catch (err) { handleError(err); } } }]),
            { label: 'Delete invoice', icon: 'trash-2', tone: 'danger', onClick: async () => {
              if (pays.length) { handleError(new Error('This invoice has payments and cannot be deleted. Delete the payments first.')); return; }
              if (await confirmDialog({ title: 'Delete invoice?', message: `Permanently delete ${inv.number}? The order is not affected.`, confirmText: 'Delete', tone: 'danger' })) { try { deleteInvoice(inv.id); toast('Invoice deleted'); location.hash = '#/invoices'; } catch (err) { handleError(err); } }
            } },
          ]);
          break;
      }
    } catch (err) { handleError(err); }
  });
}
