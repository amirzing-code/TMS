"""End-to-end functional test of the Tailor Management System.

    python -m http.server 8765 --bind 127.0.0.1   (from the project root, in another terminal)
    python tests/e2e.py [base_url]

Drives the real UI in headless Chrome (Playwright, channel="chrome") and verifies results
through the app's own services. Exits non-zero on the first failure.
"""
import json
import os
import sys
import tempfile
from playwright.sync_api import sync_playwright, expect

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8765/'
TMP = tempfile.mkdtemp(prefix='tms-e2e-')
errors = []
passed = 0


def check(cond, msg):
    global passed
    if not cond:
        raise AssertionError(msg)
    passed += 1
    print('  ✓', msg)


def svc(page, js):
    """Evaluate JS with the app's services available as S.<module>."""
    return page.evaluate("""async (code) => {
      const S = {
        db: await import('./src/services/storage.js'),
        fin: await import('./src/services/financial.js'),
        order: await import('./src/services/order.js'),
        inv: await import('./src/services/invoice.js'),
        pay: await import('./src/services/payment.js'),
        backup: await import('./src/services/backup.js'),
      };
      return await (new Function('S', 'return (async () => {' + code + '})()'))(S);
    }""", js)


def submit_modal(page, form_id):
    page.click(f'button[type=submit][form={form_id}]')


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome', headless=True)
        ctx = browser.new_context(viewport={'width': 1366, 'height': 900}, accept_downloads=True, service_workers='block')
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(f'pageerror: {e}'))
        page.on('console', lambda m: m.type == 'error' and errors.append(f'console: {m.text}'))
        page.goto(BASE + '#/dashboard')
        page.wait_for_selector('.page h1')
        page.evaluate('localStorage.clear()')
        page.reload()
        page.wait_for_selector('.page h1')

        print('\n1. First run defaults')
        n = svc(page, "return [S.db.getAll('customers').length, S.db.getAll('clothingTypes').length, S.db.getAll('measurementTemplates').length, S.db.getAll('orders').length]")
        check(n[0] == 0 and n[3] == 0, 'no fake customers/orders on first run')
        check(n[1] >= 10 and n[2] >= 3, f'default catalog ({n[1]}) and templates ({n[2]}) seeded')

        print('\n2. Customer CRUD + validation')
        page.goto(BASE + '#/customers')
        page.click('[data-action=new]')
        submit_modal(page, 'customer-form')
        expect(page.locator('#customer-form .field-error').first).to_contain_text('cannot be empty')
        check(True, 'empty name shows validation error')
        page.fill('#customer-form [name=phone]', 'abc')
        page.fill('#customer-form [name=name]', 'Ahmad bin Ali')
        submit_modal(page, 'customer-form')
        expect(page.locator('#customer-form .field-error').first).to_contain_text('Phone')
        check(True, 'invalid phone rejected')
        page.fill('#customer-form [name=phone]', '012-345 6789')
        page.fill('#customer-form [name=email]', 'ahmad@example.com')
        submit_modal(page, 'customer-form')
        page.wait_for_url('**/#/customers/*')
        cid = page.url.split('/customers/')[1]
        c = svc(page, f"return S.db.getById('customers', '{cid}')")
        check(c['code'] == 'CUS-000001', f"customer ID generated: {c['code']}")
        wa = page.locator('a.btn-whatsapp').get_attribute('href')
        check(wa.startswith('https://wa.me/60123456789?text='), f'WhatsApp link encoded: {wa[:40]}…')

        # Second customer via service for later tests
        cid2 = svc(page, "const m = await import('./src/services/customer.js'); return m.createCustomer({name:'Siti Aminah', phone:'013-999 8888'}).id")

        print('\n3. Measurements')
        page.click('[data-tab=measurements]')
        page.click('[data-action=new-m]')
        page.select_option('#ms-form [name=templateId]', label='Baju Melayu')
        page.fill('#ms-form [name=v_chest]', '40')
        page.fill('#ms-form [name=v_waist]', '34.5')
        page.fill('#ms-form [name=v_shoulder]', '17')
        submit_modal(page, 'ms-form')
        page.wait_for_selector('.measure-card')
        m = svc(page, f"return S.db.getAll('measurements').find(x => x.customerId === '{cid}')")
        check(m['values']['chest'] == 40 and m['values']['waist'] == 34.5, 'measurement values stored as numbers')
        check(len(m['fields']) == 13, 'measurement snapshot has 13 Baju Melayu fields')
        mid = m['id']
        # Template edit must not change the record
        svc(page, "const t = S.db.getAll('measurementTemplates').find(t => t.name === 'Baju Melayu'); const ms = await import('./src/services/measurement.js'); ms.updateTemplate(t.id, {name: t.name, fields: [...t.fields, {label: 'Collar Height'}]});")
        m2 = svc(page, f"return S.db.getById('measurements', '{mid}')")
        check(len(m2['fields']) == 13, 'editing template leaves existing measurement unchanged')
        # Duplicate + invalid value
        dup = svc(page, f"const ms = await import('./src/services/measurement.js'); const d = ms.duplicateMeasurement('{mid}'); return d.values.chest")
        check(dup == 40, 'duplicate measurement copies values')
        bad = svc(page, f"const ms = await import('./src/services/measurement.js'); try {{ ms.createMeasurement({{customerId:'{cid}', templateId: S.db.getById('measurements','{mid}').templateId, values:{{chest:-5}}}}); return 'saved'; }} catch(e) {{ return e.message; }}")
        check('positive number' in bad, f'negative measurement rejected: {bad}')

        print('\n4. Order with multiple items, custom price, charge, discount and deposit')
        page.goto(BASE + f'#/orders/new?customer={cid}')
        page.wait_for_selector('#order-form')
        first = page.locator('.item-card').nth(0)
        first.locator('[data-f=clothingTypeId]').select_option(label='Baju Melayu Teluk Belanga — RM 180.00')
        first = page.locator('.item-card').nth(0)
        first.locator('[data-f=quantity]').fill('2')
        first.locator('[data-f=measurementId]').select_option(mid)
        page.click('[data-add-item]')
        second = page.locator('.item-card').nth(1)
        second.locator('[data-f=clothingTypeId]').select_option(label='Trousers — RM 80.00')
        second = page.locator('.item-card').nth(1)
        second.locator('[data-f=customPrice]').fill('70')
        page.click('[data-preset]:has-text("Embroidery")')
        page.fill('[name=discountValue]', '10')
        page.fill('[name=depositAmount]', '100')
        due = page.input_value('[name=dueDate]')
        check(due != '', f'due date suggested from production days: {due}')
        expect(page.locator('#sa-total')).to_have_text('RM 460.00')
        check(True, 'live total RM 460.00 (2×180 + 70 + 40 − 10)')
        page.click('#order-form button[type=submit]')
        page.wait_for_url('**/#/orders/*')
        oid = page.url.split('/orders/')[1]
        o = svc(page, f"""const o = S.db.getById('orders','{oid}'); const f = S.fin.orderFinance(o);
            const inv = S.fin.invoicesForOrder(o.id)[0];
            return {{number:o.number, total:o.total, items:o.items.length, paid:f.paid, balance:f.balance, status:f.paymentStatus, inv: inv && {{n: inv.number, total: inv.total}}, pays: S.fin.paymentsForOrder(o.id).map(p => [p.number, p.type, p.amount])}}""")
        year = svc(page, "return new Date().getFullYear()")
        check(o['number'] == f'ORD-{year}-0001', f"order number {o['number']}")
        check(o['total'] == 460 and o['items'] == 2, 'order total 460 with 2 items')
        check(o['inv'] and o['inv']['n'] == f'INV-{year}-0001' and o['inv']['total'] == 460, f"invoice issued {o['inv']}")
        check(o['pays'] == [[f'RCP-{year}-0001', 'deposit', 100]], f"deposit receipt {o['pays']}")
        check(o['paid'] == 100 and o['balance'] == 360 and o['status'] == 'partial', 'balance 360, partially paid')

        print('\n5. Payments: overpayment blocked, partial, full, delete recalculates')
        page.click('.page-actions [data-action=pay]')
        page.fill('#pay-form [name=amount]', '500')
        submit_modal(page, 'pay-form')
        expect(page.locator('.toast-error').last).to_contain_text('exceeds the outstanding balance')
        check(True, 'overpayment blocked with friendly message')
        page.fill('#pay-form [name=amount]', '200')
        page.select_option('#pay-form [name=method]', 'duitnow')
        submit_modal(page, 'pay-form')
        page.wait_for_selector('#pay-form', state='detached')
        f = svc(page, f"const o = S.db.getById('orders','{oid}'); return S.fin.orderFinance(o)")
        check(f['paid'] == 300 and f['balance'] == 160, 'partial payment: paid 300, balance 160')
        svc(page, f"const inv = S.fin.invoicesForOrder('{oid}')[0]; S.pay.recordPayment({{invoiceId: inv.id, amount: 160, method: 'cash'}})")
        st = svc(page, f"const inv = S.fin.invoicesForOrder('{oid}')[0]; return [S.fin.invoiceStatus(inv), S.fin.orderFinance(S.db.getById('orders','{oid}')).paymentStatus, S.db.getAll('payments').map(p=>p.type)]")
        check(st[0] == 'paid' and st[1] == 'paid', f'full payment → invoice & order paid {st}')
        svc(page, "const p = S.db.getAll('payments').find(p => p.amount === 160); S.pay.deletePayment(p.id)")
        st = svc(page, f"const inv = S.fin.invoicesForOrder('{oid}')[0]; return [S.fin.invoiceStatus(inv), S.fin.invoiceFinance(inv).balance]")
        check(st == ['partial', 160], f'deleting payment recalculates → {st}')
        nums = svc(page, "return S.db.getAll('payments').map(p => p.number)")
        check(len(nums) == len(set(nums)), f'receipt numbers unique {nums}')

        print('\n6. Production workflow')
        page.goto(BASE + f'#/orders/{oid}')
        page.click('[data-action=next]')  # confirmed -> cutting
        page.wait_for_timeout(200)
        s = svc(page, f"return S.db.getById('orders','{oid}').status")
        check(s == 'cutting', 'move to next stage (cutting)')
        page.goto(BASE + '#/production')
        page.wait_for_selector('.kanban')
        page.drag_and_drop(f'.d-only .k-card[data-id="{oid}"]', '.d-only [data-col=sewing]')
        page.wait_for_timeout(300)
        s = svc(page, f"return S.db.getById('orders','{oid}').status")
        check(s == 'sewing', 'drag & drop on Kanban moves order to Sewing')
        svc(page, f"S.order.setStatus('{oid}', 'ready')")
        page.goto(BASE + '#/dashboard')
        expect(page.locator('.ready-strip')).to_be_visible()
        check(True, 'ready order shown prominently on dashboard')
        svc(page, f"S.order.setStatus('{oid}', 'collected')")
        o = svc(page, f"const o = S.db.getById('orders','{oid}'); return [o.collectionDate, o.statusHistory.length, S.fin.orderFinance(o).paymentStatus]")
        check(o[0] != '' and o[1] >= 5, f'collection date recorded, history kept ({o[1]} entries)')
        check(o[2] == 'partial', 'collected status independent from paid status')

        print('\n7. Snapshots: catalog price and customer changes do not alter history')
        svc(page, "const ct = S.db.getAll('clothingTypes').find(c => c.name === 'Baju Melayu Teluk Belanga'); S.db.update('clothingTypes', ct.id, {basePrice: 250})")
        svc(page, f"const m = await import('./src/services/customer.js'); m.updateCustomer('{cid}', {{...S.db.getById('customers','{cid}'), name: 'Ahmad Ali (renamed)'}})")
        snap = svc(page, f"const o = S.db.getById('orders','{oid}'); const inv = S.fin.invoicesForOrder(o.id)[0]; return [o.items[0].unitPrice, o.total, inv.items[0].unitPrice, inv.customerSnapshot.name]")
        check(snap[0] == 180 and snap[1] == 460 and snap[2] == 180, f'order & invoice keep agreed price {snap[:3]}')
        check(snap[3] == 'Ahmad bin Ali', 'invoice keeps original customer name')

        print('\n8. Overdue, cancel, delete rules')
        o2 = svc(page, f"""const ct = S.db.getAll('clothingTypes').find(c => c.name === 'Kemeja');
            const o = S.order.createOrder({{customerId:'{cid2}', orderDate:'2026-01-05', dueDate:'2026-01-10', items:[{{clothingTypeId: ct.id, quantity:1, unitPrice: ct.basePrice}}]}});
            return {{id:o.id, overdue: S.order.isOverdue(o), number: o.number}}""")
        check(o2['overdue'], f"order due in the past is overdue ({o2['number']})")
        r = svc(page, f"try {{ S.order.deleteOrder('{oid}'); return 'deleted'; }} catch(e) {{ return e.message; }}")
        check('payments recorded' in r, 'order with payments cannot be deleted')
        r = svc(page, f"const m = await import('./src/services/customer.js'); try {{ m.deleteCustomer('{cid}'); return 'deleted'; }} catch(e) {{ return e.message; }}")
        check('Archive' in r, 'customer with orders cannot be deleted (archive instead)')
        svc(page, f"S.order.cancelOrder('{o2['id']}', 'Customer changed mind')")
        s = svc(page, f"const sm = S.fin.summary('2026-01-01','2026-01-31'); return [S.db.getById('orders','{o2['id']}').status, sm.salesRevenue]")
        check(s == ['cancelled', 0], 'cancelled order excluded from revenue')
        bad = svc(page, f"try {{ S.order.createOrder({{customerId:'{cid2}', items:[]}}); return 'saved'; }} catch(e) {{ return e.message; }}")
        check('at least one item' in bad, 'order without items rejected')
        bad = svc(page, f"try {{ S.order.createOrder({{customerId:'{cid2}', items:[{{name:'X', quantity:0, unitPrice:10}}]}}); return 'saved'; }} catch(e) {{ return e.message; }}")
        check('greater than zero' in bad, 'zero quantity rejected')

        print('\n9. Expenses + dashboard/report figures')
        page.goto(BASE + '#/expenses')
        page.click('[data-action=new]')
        page.select_option('#exp-form [name=category]', 'Fabric')
        page.fill('#exp-form [name=description]', 'Cotton 10m')
        page.fill('#exp-form [name=amount]', '50')
        submit_modal(page, 'exp-form')
        page.wait_for_selector('#exp-form', state='detached')
        sm = svc(page, "const {today, startOfMonth, endOfMonth} = await import('./src/utils/date.js'); return S.fin.summary(startOfMonth(today()), endOfMonth(today()))")
        check(sm['paymentsReceived'] == 300 and sm['expenses'] == 50 and sm['netCashFlow'] == 250, f'month: received 300, expenses 50, net 250')
        check(sm['salesRevenue'] == 460, 'sales revenue 460 (separate from cash received)')
        page.goto(BASE + '#/dashboard')
        txt = page.locator('.fin-grid').inner_text()
        check('RM 250.00' in txt and 'RM 300.00' in txt, 'dashboard shows real computed figures')
        for r in ['daily', 'monthly', 'yearly', 'customers', 'orders', 'production', 'payments', 'outstanding', 'expenses', 'clothing']:
            page.goto(BASE + f'#/reports?r={r}')
            page.wait_for_selector('.page h2.section-title')
        check(True, 'all 10 reports render')
        page.goto(BASE + '#/reports?r=outstanding')
        page.select_option('#r-preset', 'all')
        page.wait_for_timeout(200)
        check('RM 160.00' in page.locator('.page').inner_text(), 'outstanding report lists RM 160.00 balance')
        with page.expect_download() as d:
            page.click('[data-action=csv]')
        path = os.path.join(TMP, d.value.suggested_filename)
        d.value.save_as(path)
        raw = open(path, 'rb').read()
        check(raw.startswith(b'\xef\xbb\xbf'), 'report CSV has UTF-8 BOM for Excel')

        print('\n10. PDF export')
        inv_id = svc(page, f"return S.fin.invoicesForOrder('{oid}')[0].id")
        page.goto(BASE + f'#/invoices/{inv_id}')
        with page.expect_download(timeout=20000) as d:
            page.click('[data-action=pdf]')
        path = os.path.join(TMP, d.value.suggested_filename)
        d.value.save_as(path)
        data = open(path, 'rb').read()
        check(data[:4] == b'%PDF' and len(data) > 3000 and d.value.suggested_filename == f'INV-{year}-0001.pdf', f'invoice PDF generated ({len(data)} bytes)')
        pid = svc(page, "return S.db.getAll('payments')[0].id")
        page.goto(BASE + f'#/payments?view={pid}')
        page.wait_for_selector('.doc')
        with page.expect_download(timeout=20000) as d:
            page.click('[data-act=pdf]')
        check(d.value.suggested_filename.startswith('RCP-'), 'receipt PDF generated')

        print('\n11. JSON backup → replace restore → merge restore')
        page.goto(BASE + '#/backup')
        with page.expect_download() as d:
            page.click('[data-action=download]')
        bpath = os.path.join(TMP, d.value.suggested_filename)
        d.value.save_as(bpath)
        b = json.load(open(bpath, encoding='utf-8'))
        check(d.value.suggested_filename.startswith('TMS_Backup_') and b['format'] == 'tms-backup' and b['schemaVersion'] == 1, f'backup file {d.value.suggested_filename}')
        check(b['counts']['orders'] == 2 and b['counts']['payments'] == 2, f"backup counts {b['counts']}")
        last = svc(page, "return S.db.getMeta().lastBackupAt")
        check(bool(last), 'last backup time recorded')
        # Change data, then restore (replace)
        svc(page, "const m = await import('./src/services/customer.js'); m.createCustomer({name: 'Temp Customer'})")
        page.click('[data-tab=restore]')
        page.set_input_files('#restore-file', bpath)
        page.wait_for_selector('text=passed validation')
        page.uncheck('#dl-copy')
        page.click('[data-action=do-restore]')
        page.click('.confirm [data-ok]')
        page.wait_for_timeout(500)
        n = svc(page, "return S.db.getAll('customers').map(c => c.name)")
        check('Temp Customer' not in n and len(n) == 2, f'replace restore brought back backup state {n}')
        snaps = page.evaluate("async () => (await import('./src/services/idb.js')).listSnapshots().then(s => s.length)")
        check(snaps >= 1, 'safety snapshot saved to IndexedDB before restore')
        # Merge: add a customer locally, merge backup -> both kept, nothing duplicated
        svc(page, "const m = await import('./src/services/customer.js'); m.createCustomer({name: 'Local Only'})")
        page.click('[data-tab=restore]') if page.locator('[data-tab=restore]').count() else None
        page.set_input_files('#restore-file', bpath)
        page.wait_for_selector('text=passed validation')
        page.check('input[name=mode][value=merge]')
        page.wait_for_selector('#strategy')
        page.uncheck('#dl-copy')
        page.click('[data-action=do-restore]')
        page.click('.confirm [data-ok]')
        page.wait_for_timeout(500)
        n = svc(page, "return [S.db.getAll('customers').length, S.db.getAll('orders').length, S.db.getAll('payments').length]")
        check(n == [3, 2, 2], f'merge keeps local record and does not duplicate {n}')
        # Invalid backup
        bad_path = os.path.join(TMP, 'bad.json')
        bad = json.loads(json.dumps(b))
        bad['data']['customers'].append(dict(bad['data']['customers'][0]))
        json.dump(bad, open(bad_path, 'w'))
        page.click('[data-action=clear-restore]') if page.locator('[data-action=clear-restore]').count() else None
        page.set_input_files('#restore-file', bad_path)
        page.wait_for_selector('text=cannot be restored')
        check('duplicate ID' in page.locator('.page').inner_text(), 'duplicate IDs detected in invalid backup')
        notjson = os.path.join(TMP, 'x.json')
        open(notjson, 'w').write('{oops')
        page.click('[data-action=clear-restore]')
        page.set_input_files('#restore-file', notjson)
        expect(page.locator('.toast-error').last).to_contain_text('not valid JSON')
        check(True, 'malformed JSON rejected without changing data')

        print('\n12. CSV import (mapping, duplicates, errors) and export')
        csvp = os.path.join(TMP, 'customers.csv')
        open(csvp, 'w', encoding='utf-8').write('Nama,No Telefon,E-mail,Remarks\nNurul Huda,011-2223 3344,nurul@x.com,VIP\nDup Person,013-999 8888,,dup of Siti\n,012-000 1111,,missing name\nBad Email,019-555 1212,not-an-email,\n')
        page.click('[data-tab=csv]')
        page.select_option('#imp-target', 'customers')
        page.set_input_files('#csv-file', csvp)
        page.wait_for_selector('.preview-table')
        mapped = page.eval_on_selector('[data-map=name]', 'e => e.value')
        check(mapped == '0', 'auto-mapped "Nama" column to Full Name')
        txt = page.locator('.preview-table').inner_text()
        check(txt.count('Error') == 2 and 'Duplicate' in txt, 'preview flags 2 errors and 1 duplicate')
        page.click('[data-action=do-import]')
        page.wait_for_selector('text=Import complete')
        txt = page.locator('.page').inner_text()
        check('1 created' in txt and '1 skipped' in txt and '2 not imported' in txt, 'import summary: 1 created, 1 skipped, 2 not imported')
        with page.expect_download() as d:
            page.click('[data-action=err-report]')
        check('Import_Errors' in d.value.suggested_filename, 'error report downloadable (invalid rows not silently discarded)')
        with page.expect_download() as d:
            page.click('[data-export=customers]')
        p2 = os.path.join(TMP, d.value.suggested_filename); d.value.save_as(p2)
        rows = open(p2, encoding='utf-8-sig').read().strip().splitlines()
        check(len(rows) == 1 + 4, f'customer CSV export has header + 4 rows')

        print('\n13. Storage full handling')
        before = svc(page, "return S.db.getAll('customers').length")
        page.evaluate("""() => { window.__origSet = Storage.prototype.setItem; Storage.prototype.setItem = function(k, v) { if (k === 'tms.db.v1') throw new DOMException('full', 'QuotaExceededError'); return window.__origSet.call(this, k, v); }; }""")
        page.goto(BASE + '#/customers')
        page.click('[data-action=new]')
        page.fill('#customer-form [name=name]', 'Should Not Save')
        submit_modal(page, 'customer-form')
        expect(page.locator('.modal-title', has_text='Storage is full')).to_be_visible()
        after = svc(page, "return S.db.getAll('customers').length")
        page.evaluate("() => { Storage.prototype.setItem = window.__origSet; }")
        check(before == after, 'quota error shows warning and keeps existing data unchanged')
        page.keyboard.press('Escape'); page.keyboard.press('Escape')

        print('\n14. Persistence + PIN lock')
        page.goto(BASE + '#/settings')
        page.click('[data-sec=security]')
        page.fill('#f-pin [name=pin]', '1234')
        page.fill('#f-pin [name=pin2]', '1234')
        page.click('#f-pin button[type=submit]')
        page.wait_for_timeout(300)
        page.reload()
        page.wait_for_selector('#lock-pin')
        page.fill('#lock-pin', '0000'); page.keyboard.press('Enter')
        expect(page.locator('#lock-err')).to_have_text('Incorrect PIN.')
        page.fill('#lock-pin', '1234'); page.keyboard.press('Enter')
        page.wait_for_selector('#lock-pin', state='detached')
        n = svc(page, "return [S.db.getAll('customers').length, S.db.getAll('orders').length]")
        check(n == [4, 2], f'data survives reload; PIN lock works ({n})')
        svc(page, "(await import('./src/services/pin.js')).disablePin()")

        print('\n15. Global search')
        page.keyboard.press('Control+k')
        page.fill('#pal-q', 'Siti')
        expect(page.locator('.pal-item').first).to_contain_text('Siti')
        page.keyboard.press('Enter')
        page.wait_for_url('**/#/customers/*')
        check(True, 'Ctrl+K search finds and opens customer')

        ctx.close()
        browser.close()

    if errors:
        print('\nJS ERRORS:')
        for e in errors:
            print('  ', e)
        sys.exit(1)
    print(f'\nALL {passed} CHECKS PASSED')


if __name__ == '__main__':
    try:
        main()
    except AssertionError as e:
        print('\nFAILED:', e)
        for x in errors:
            print('  ', x)
        sys.exit(1)
