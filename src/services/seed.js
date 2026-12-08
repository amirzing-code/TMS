// Default configuration created on first run: settings, measurement templates and a starter
// clothing catalog. These are editable configuration, not business data — no customers,
// orders or payments are ever pre-filled.
import { uuid, slugKey } from '../utils/id-generator.js';
import { nowISO } from '../utils/date.js';
import { t, td, detectLang } from '../i18n/i18n.js';

export function defaultSettings() {
  return {
    business: { name: 'My Tailor Shop', logo: '', address: '', phone: '', whatsapp: '', email: '', website: '', regNo: '' },
    invoice: {
      orderPrefix: 'ORD', invoicePrefix: 'INV', receiptPrefix: 'RCP', customerPrefix: 'CUS',
      numberFormat: 'year',
      footer: 'Thank you for your business!',
      paymentInstructions: 'Payment can be made by cash, bank transfer or DuitNow QR.',
      terms: 'Orders not collected within 60 days of the completion date may be disposed of. Deposits are non-refundable once cutting has started.',
      defaultDueDays: 7,
      taxEnabled: false, taxLabel: 'SST', taxRate: 0,
      allowOverpayment: false,
    },
    measurement: { unit: 'in' },
    currency: { code: 'MYR', symbol: 'RM' },
    appearance: { theme: 'system' },
    backup: { reminder: 'weekly', warnDays: 7 },
    telegram: { enabled: false, endpoint: '', apiKey: '' },
    app: { language: detectLang(), dateFormat: 'DD/MM/YYYY', timeFormat: '12h', defaultOrderStatus: 'confirmed', defaultPaymentMethod: 'cash' },
    security: { pinEnabled: false, pinHash: '', pinSalt: '', autoLockMinutes: 0 },
    charges: [
      { id: uuid(), name: 'Premium Fabric', amount: 50 },
      { id: uuid(), name: 'Special Design', amount: 30 },
      { id: uuid(), name: 'Embroidery', amount: 40 },
      { id: uuid(), name: 'Urgent Order', amount: 50 },
      { id: uuid(), name: 'Additional Alteration', amount: 20 },
      { id: uuid(), name: 'Custom Fitting', amount: 20 },
    ],
  };
}

const T = (name, labels) => ({
  id: uuid(), name, status: 'active', notes: '',
  fields: labels.map((label) => ({ key: slugKey(label), label })),
  createdAt: nowISO(), updatedAt: nowISO(),
});

export function defaultTemplates() {
  return [
    T('Baju Melayu', ['Chest', 'Waist', 'Hip', 'Shoulder', 'Sleeve Length', 'Shirt Length', 'Neck', 'Wrist', 'Armhole', 'Bicep', 'Cuff', 'Front Length', 'Back Length']),
    T('Trousers', ['Waist', 'Hip', 'Thigh', 'Knee', 'Bottom', 'Inseam', 'Outseam', 'Rise', 'Trouser Length']),
    T('Shirt', ['Chest', 'Waist', 'Shoulder', 'Sleeve Length', 'Shirt Length', 'Neck', 'Wrist', 'Armhole', 'Bicep']),
    T('Baju Kurung', ['Bust', 'Waist', 'Hip', 'Shoulder', 'Sleeve Length', 'Blouse Length', 'Armhole', 'Wrist', 'Skirt Waist', 'Skirt Hip', 'Skirt Length']),
    T('Jacket / Suit', ['Chest', 'Waist', 'Hip', 'Shoulder', 'Sleeve Length', 'Jacket Length', 'Neck', 'Bicep', 'Back Width']),
    T('Dress', ['Bust', 'Under Bust', 'Waist', 'Hip', 'Shoulder', 'Sleeve Length', 'Armhole', 'Dress Length']),
  ];
}

export function defaultClothingTypes(templates) {
  const t = (name) => templates.find((x) => x.name === name)?.id || '';
  const C = (name, category, basePrice, productionDays, template, description = '', defaultFabric = '') => ({
    id: uuid(), name, category, description, basePrice, productionDays, templateId: t(template),
    defaultFabric, defaultNotes: '', status: 'active', createdAt: nowISO(), updatedAt: nowISO(),
  });
  return [
    C('Baju Melayu Teluk Belanga', 'Traditional', 180, 14, 'Baju Melayu', 'Classic Johor-style Baju Melayu with round neckline.', 'Cotton'),
    C('Baju Melayu Cekak Musang', 'Traditional', 190, 14, 'Baju Melayu', 'Baju Melayu with raised collar and buttons.', 'Cotton'),
    C('Baju Kurung', 'Traditional', 150, 14, 'Baju Kurung', 'Traditional blouse and skirt set.'),
    C('Kurta', 'Traditional', 120, 10, 'Shirt'),
    C('Kemeja', 'Shirts', 90, 7, 'Shirt', 'Tailored shirt.'),
    C('Trousers', 'Bottoms', 80, 7, 'Trousers'),
    C('Blazer', 'Formal', 450, 21, 'Jacket / Suit'),
    C('Suit', 'Formal', 750, 28, 'Jacket / Suit', 'Two-piece suit (jacket and trousers).'),
    C('Dress', 'Womenswear', 200, 14, 'Dress'),
    C('Alteration Service', 'Alteration', 20, 3, '', 'General alteration work.'),
  ];
}

export const ORDER_STATUSES = [
  { key: 'pending', label: 'Pending Confirmation', tone: 'neutral' },
  { key: 'confirmed', label: 'Confirmed', tone: 'info' },
  { key: 'cutting', label: 'Cutting', tone: 'violet' },
  { key: 'sewing', label: 'Sewing', tone: 'indigo' },
  { key: 'fitting', label: 'Fitting', tone: 'cyan' },
  { key: 'alteration', label: 'Alteration', tone: 'warning' },
  { key: 'ready', label: 'Ready for Collection', tone: 'success' },
  { key: 'collected', label: 'Collected', tone: 'muted' },
  { key: 'cancelled', label: 'Cancelled', tone: 'danger' },
];

export const PRODUCTION_COLUMNS = ['confirmed', 'cutting', 'sewing', 'fitting', 'alteration', 'ready'];

export const PAYMENT_METHODS = [
  { key: 'cash', label: 'Cash' },
  { key: 'bank_transfer', label: 'Bank Transfer' },
  { key: 'duitnow', label: 'DuitNow QR' },
  { key: 'credit_card', label: 'Credit Card' },
  { key: 'debit_card', label: 'Debit Card' },
  { key: 'ewallet', label: 'E-Wallet' },
  { key: 'other', label: 'Other' },
];

export const EXPENSE_CATEGORIES = ['Fabric', 'Sewing Materials', 'Electricity', 'Rent', 'Staff', 'Equipment', 'Maintenance', 'Transport', 'Other'];

export const statusLabel = (k) => t(ORDER_STATUSES.find((s) => s.key === k)?.label || k);
export const statusTone = (k) => ORDER_STATUSES.find((s) => s.key === k)?.tone || 'neutral';
export const methodLabel = (k) => t(PAYMENT_METHODS.find((m) => m.key === k)?.label || k || '—');
/** Display label for an expense category (stored in English; custom categories shown as typed). */
export const categoryLabel = (c) => td(c);
