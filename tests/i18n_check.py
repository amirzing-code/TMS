"""Bahasa Melayu coverage check.

Creates sample data, switches the interface to Malay, then visits every page, tab, report and
common dialog. It reports:
  * strings passed to t() that have no Malay translation (missing dictionary keys)
  * visible text / placeholders / aria-labels / titles that still look English (not wrapped in t())
  * dictionary entries whose {placeholders} differ between English and Malay
  * JavaScript errors

    python -m http.server 8765 --bind 127.0.0.1   (in another terminal)
    python tests/i18n_check.py [base_url] [--strict]

With --strict the script exits with status 1 when anything is found.
"""
import re
import sys
from playwright.sync_api import sync_playwright

ARGS = [a for a in sys.argv[1:] if not a.startswith('--')]
STRICT = '--strict' in sys.argv
BASE = ARGS[0] if ARGS else 'http://127.0.0.1:8765/'

# Words that are clearly English (not also normal Malay) — a text containing one is suspicious.
ENGLISH = re.compile(r"\b(the|and|of|your|with|this|for|not|yet|new|add|save|delete|search|orders?|customers?|payments?|"
                     r"invoices?|due|dates?|total|print|amount|balance|paid|from|has|have|been|will|are|is|was|"
                     r"please|select|choose|enter|create|record|show|hide|open|close|cancel|back|today|"
                     r"price|notes?|name|phone|address|details?|settings?|reports?|expenses?|measurements?|"
                     r"backup|restore|download|upload|export|none|all|any|more|less|than|only|when|"
                     r"what|which|who|how|there|here|cannot|can|must|should|would|could|receipt|collected|ready)\b", re.I)
# Text that is legitimately the same in both languages, or user/sample data.
ALLOW = re.compile(r"^(PDF|CSV|JSON|WhatsApp|Telegram|DuitNow( QR)?|SST|OK|PIN|Ctrl K|Esc|RM[\d ,.\-]*|[A-Z]{2,4}-[\d-]+.*|"
                   r"Tailor MS|EN|BM|English|Bahasa Melayu|.*@.*|https?://.*|[\d\s.,:/%×+\-–—()]+)$")

SAMPLE = """async () => {
  const db = await import('./src/services/storage.js');
  if (db.getAll('customers').length) return;
  const cu = await import('./src/services/customer.js');
  const ms = await import('./src/services/measurement.js');
  const od = await import('./src/services/order.js');
  const ex = await import('./src/services/expense.js');
  const c = cu.createCustomer({ name: 'Siti Aminah', phone: '0123456789', email: 'siti@contoh.my', address: 'Jalan Melati 3, Kuala Lumpur' });
  cu.createCustomer({ name: 'Ahmad Faiz', phone: '0139876543' });
  const tpl = db.getAll('measurementTemplates')[0];
  ms.createMeasurement({ customerId: c.id, templateId: tpl.id, date: new Date().toISOString().slice(0, 10), values: Object.fromEntries(tpl.fields.map((f, i) => [f.key, 30 + i])) });
  const ct = db.getAll('clothingTypes');
  const o = od.createOrder({ customerId: c.id, orderDate: '2025-01-02', dueDate: '2025-01-10', items: [{ clothingTypeId: ct[0].id, name: ct[0].name, quantity: 2, unitPrice: ct[0].basePrice }, { clothingTypeId: ct[5].id, name: ct[5].name, quantity: 1, unitPrice: ct[5].basePrice }], charges: [{ name: db.getSettings().charges[0].name, amount: 50 }], discount: 10 }, { issueInvoice: true, deposit: { amount: 100, method: 'cash' } });
  od.setStatus(o.id, 'sewing');
  od.createOrder({ customerId: c.id, items: [{ clothingTypeId: ct[2].id, name: ct[2].name, quantity: 1, unitPrice: ct[2].basePrice }] }, {});
  ex.createExpense({ date: new Date().toISOString().slice(0, 10), category: 'Fabric', description: 'Kain kapas 10 meter', amount: 120, method: 'cash' });
}"""

SCAN = """() => {
  const out = [];
  const seen = new Set();
  const push = (kind, text, where) => { text = text.replace(/\\s+/g, ' ').trim(); if (!text || seen.has(kind + text)) return; seen.add(kind + text); out.push([kind, text, where]); };
  const roots = [document.querySelector('#app'), document.querySelector('#modal-root'), document.querySelector('#toast-root')].filter(Boolean);
  for (const root of roots) {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
      const el = n.parentElement;
      if (!el || el.closest('script,style,[hidden],.icon,svg,code,kbd,.code-block,input,textarea,option[value=""]') && !el.closest('option')) continue;
      if (el.closest('[hidden]')) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      push('text', n.textContent, el.className && typeof el.className === 'string' ? el.className.split(' ')[0] : el.tagName);
    }
    root.querySelectorAll('[placeholder],[aria-label],[title]').forEach((el) => {
      for (const a of ['placeholder', 'aria-label', 'title']) if (el.getAttribute(a)) push(a, el.getAttribute(a), el.tagName.toLowerCase());
    });
  }
  return out;
}"""

PAGES = ['dashboard', 'customers', 'measurements', 'orders', 'orders/new', 'production', 'catalog', 'invoices',
         'payments', 'expenses', 'reports', 'backup', 'backup?tab=restore', 'backup?tab=csv', 'backup?tab=telegram',
         'backup?tab=snapshots', 'settings', 'more']


def main():
    errors, findings = [], {}
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome', headless=True)
        ctx = browser.new_context(viewport={'width': 1366, 'height': 900}, service_workers='block', accept_downloads=True)
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(BASE + '#/dashboard')
        page.wait_for_selector('.page h1')
        page.evaluate(SAMPLE)
        page.evaluate("() => window.TMS.db.updateSettings({ app: { language: 'ms' } })")
        page.reload()
        page.wait_for_selector('.page h1')

        ids = page.evaluate("""async () => { const db = await import('./src/services/storage.js');
          return { c: db.getAll('customers')[0].id, o: db.getAll('orders').find((o) => o.invoiceId || true).id, i: db.getAll('invoices')[0].id }; }""")
        pages = PAGES + [f"customers/{ids['c']}", f"orders/{ids['o']}", f"orders/{ids['o']}/edit", f"invoices/{ids['i']}"]
        reports = page.evaluate("async () => (await import('./src/services/report.js')).REPORTS?.map((r) => r.key) || []")
        pages += [f'reports?r={r}' for r in reports]

        def scan(label):
            page.wait_for_timeout(250)
            for kind, text, where in page.evaluate(SCAN):
                if ALLOW.match(text) or not ENGLISH.search(text):
                    continue
                findings.setdefault((kind, text), set()).add(label)

        for r in pages:
            page.goto(BASE + '#/' + r)
            page.wait_for_selector('.page h1', timeout=10000)
            scan(r)
        page.goto(BASE + '#/settings')
        page.wait_for_selector('.page h1')
        for sec in page.evaluate("() => [...document.querySelectorAll('[data-sec]')].map((e) => e.dataset.sec)"):
            page.click(f'[data-sec="{sec}"]')
            page.wait_for_selector(f'[data-sec="{sec}"].active')
            scan('settings:' + sec)

        # Dialogs
        dialogs = [
            ('quick actions', lambda: page.click('#quick-btn')),
            ('customer form', lambda: page.evaluate("async () => (await import('./src/components/forms.js')).openCustomerForm()")),
            ('measurement form', lambda: page.evaluate("async () => (await import('./src/components/forms.js')).openMeasurementForm({})")),
            ('payment form', lambda: page.evaluate("async () => (await import('./src/components/forms.js')).openPaymentForm({})")),
            ('expense form', lambda: page.evaluate("async () => (await import('./src/components/forms.js')).openExpenseForm()")),
            ('clothing form', lambda: page.evaluate("async () => (await import('./src/components/forms.js')).openClothingForm()")),
            ('template form', lambda: page.evaluate("async () => (await import('./src/components/forms.js')).openTemplateForm()")),
            ('search', lambda: page.keyboard.press('Control+k')),
            ('shortcuts', lambda: page.keyboard.press('?')),
        ]
        for name, open_ in dialogs:
            page.goto(BASE + '#/dashboard')
            page.wait_for_selector('.page h1')
            try:
                open_()
                page.wait_for_selector('.modal', timeout=3000)
                if name == 'search':
                    page.keyboard.type('Siti')
                scan('dialog:' + name)
            except Exception as e:  # noqa: BLE001
                errors.append(f'could not open {name}: {e}')
            page.keyboard.press('Escape')

        missing = page.evaluate('window.TMS.missingTranslations()')
        bad_vars = page.evaluate("""async () => { const d = (await import('./src/i18n/ms/index.js')).default; const v = (s) => [...String(s).matchAll(/\\{(\\w+)\\}/g)].map((m) => m[1]).sort().join(',');
          return Object.entries(d).filter(([k, x]) => v(k) !== v(x)).map(([k]) => k); }""")
        browser.close()

    print(f'Missing translations ({len(missing)}):')
    for m in missing:
        print('  -', m)
    print(f'\nText that still looks English ({len(findings)}):')
    for (kind, text), where in sorted(findings.items(), key=lambda x: sorted(x[1])[0]):
        print(f'  [{kind}] {text!r}  @ {", ".join(sorted(where)[:3])}')
    print(f'\nPlaceholder mismatches ({len(bad_vars)}):')
    for k in bad_vars:
        print('  -', k)
    print(f'\nJavaScript errors ({len(errors)}):')
    for e in errors:
        print('  -', e)
    if STRICT and (missing or findings or bad_vars or errors):
        sys.exit(1)


if __name__ == '__main__':
    main()
