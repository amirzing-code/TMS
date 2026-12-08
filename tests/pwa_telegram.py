"""Tests for the Telegram backup Worker, the app↔Worker integration, PWA/offline and mobile UI.

    python -m http.server 8765 --bind 127.0.0.1
    python tests/pwa_telegram.py [base_url]

The Cloudflare Worker module is executed inside Chrome (same Web APIs as Workers: fetch,
Request, FormData, crypto.subtle) with the Telegram Bot API mocked, so no real bot is needed.
"""
import sys
from playwright.sync_api import sync_playwright, expect

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8765/'
passed = 0
errors = []


def check(cond, msg):
    global passed
    if not cond:
        raise AssertionError(msg)
    passed += 1
    print('  ✓', msg)


WORKER_HARNESS = """
async () => {
  const W = await import('./cloudflare-worker/src/worker.js');
  const TOKEN = '123456:SECRET-BOT-TOKEN', KEY = 'k_' + 'x'.repeat(40);
  const env = { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: '987654', BACKUP_API_KEY: KEY, ALLOWED_ORIGIN: 'https://tailor.example.com', MAX_BACKUP_BYTES: '200000' };
  const calls = [];
  const realFetch = window.fetch;
  window.fetch = async (url, init) => {
    if (String(url).startsWith('https://api.telegram.org/')) {
      const method = String(url).split('/').pop();
      const entry = { method, url: String(url) };
      if (init.body instanceof FormData) { entry.chat = init.body.get('chat_id'); const d = init.body.get('document'); entry.filename = d && d.name; entry.caption = init.body.get('caption'); }
      calls.push(entry);
      if (method === 'getMe') return new Response(JSON.stringify({ ok: true, result: { username: 'tms_test_bot' } }));
      if (method === 'getChat') return new Response(JSON.stringify({ ok: true, result: { id: 987654 } }));
      if (method === 'sendDocument') return new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }));
    }
    return realFetch(url, init);
  };
  // Fake request object so we can set Origin (a forbidden header for real browser Requests).
  const req = (path, { method = 'GET', headers = {}, body = null } = {}) => {
    const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    const real = new Request('https://w.test' + path, { method, body });
    if (real.headers.get('content-type') && !h['content-type']) h['content-type'] = real.headers.get('content-type');
    return { url: 'https://w.test' + path, method, headers: { get: (k) => h[k.toLowerCase()] ?? null }, formData: () => real.formData() };
  };
  const call = async (r, e = env) => { const res = await W.default.fetch(r, e); const text = await res.text(); return { status: res.status, body: text, acao: res.headers.get('Access-Control-Allow-Origin') }; };
  const backupFile = (obj, name = 'TMS_Backup_2026-12-08_110000.json') => { const f = new FormData(); f.append('file', new Blob([JSON.stringify(obj)], { type: 'application/json' }), name); f.append('meta', JSON.stringify({ business: 'Test Shop' })); return f; };
  const valid = { format: 'tms-backup', backupAt: new Date().toISOString(), counts: { customers: 3, orders: 2 }, data: { customers: [] } };
  const O = { Origin: 'https://tailor.example.com' };
  const out = {};
  out.unconfigured = await call(req('/health', { headers: { 'X-API-Key': KEY } }), { ...env, TELEGRAM_BOT_TOKEN: '' });
  out.badOrigin = await call(req('/health', { headers: { Origin: 'https://evil.example', 'X-API-Key': KEY } }));
  out.preflight = await call(req('/backup', { method: 'OPTIONS', headers: O }));
  out.noKey = await call(req('/health', { headers: O }));
  out.wrongKey = await call(req('/health', { headers: { ...O, 'X-API-Key': KEY + 'x' } }));
  out.health = await call(req('/health', { headers: { ...O, 'X-API-Key': KEY } }));
  out.notFound = await call(req('/nope', { headers: { ...O, 'X-API-Key': KEY } }));
  out.backupOk = await call(req('/backup', { method: 'POST', headers: { ...O, 'X-API-Key': KEY }, body: backupFile(valid) }));
  out.badJson = await call(req('/backup', { method: 'POST', headers: { ...O, 'X-API-Key': KEY }, body: (() => { const f = new FormData(); f.append('file', new Blob(['{oops']), 'TMS_Backup_x1234567.json'); return f; })() }));
  out.notTms = await call(req('/backup', { method: 'POST', headers: { ...O, 'X-API-Key': KEY }, body: backupFile({ hello: 1 }) }));
  out.tooBig = await call(req('/backup', { method: 'POST', headers: { ...O, 'X-API-Key': KEY }, body: backupFile({ ...valid, pad: 'x'.repeat(250000) }) }));
  out.evilName = await call(req('/backup', { method: 'POST', headers: { ...O, 'X-API-Key': KEY }, body: backupFile(valid, '../../etc/passwd') }));
  W._internal.memoryBuckets.clear();
  const statuses = [];
  for (let i = 0; i < 12; i++) statuses.push((await call(req('/health', { headers: { ...O, 'X-API-Key': KEY, 'CF-Connecting-IP': '1.2.3.4' } }))).status);
  out.rate = statuses;
  out.calls = calls;
  out.leak = JSON.stringify(out).split(TOKEN).length - 1 - calls.filter(c => c.url.includes(TOKEN)).length;
  window.fetch = realFetch;
  return out;
}
"""

INTEGRATION = """
async () => {
  const W = await import('./cloudflare-worker/src/worker.js');
  const env = { TELEGRAM_BOT_TOKEN: 't0k3n', TELEGRAM_CHAT_ID: '1', BACKUP_API_KEY: 'app-key-123', ALLOWED_ORIGIN: location.origin };
  W._internal.memoryBuckets.clear();
  const sent = [];
  const realFetch = window.fetch;
  window.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith('https://api.telegram.org/')) {
      const m = u.split('/').pop();
      if (m === 'sendDocument') { const d = init.body.get('document'); sent.push({ name: d.name, size: d.size, json: JSON.parse(await d.text()) }); return new Response(JSON.stringify({ ok: true, result: { message_id: 7 } })); }
      return new Response(JSON.stringify({ ok: true, result: { username: 'shop_backup_bot' } }));
    }
    if (u.startsWith('https://worker.test/')) {
      // Route the app's request into the Worker module.
      const h = new Headers(init.headers || {});
      const real = new Request(u, init);
      const fake = { url: u, method: init.method || 'GET', headers: { get: (k) => k.toLowerCase() === 'origin' ? location.origin : (h.get(k) ?? real.headers.get(k)) }, formData: () => real.formData() };
      return W.default.fetch(fake, env);
    }
    return realFetch(url, init);
  };
  window.__tgSent = sent;
  return true;
}
"""


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome', headless=True)

        print('\n1. Cloudflare Worker (executed in browser runtime, Telegram mocked)')
        ctx = browser.new_context(service_workers='block')
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(BASE + '#/dashboard')
        page.wait_for_selector('.page h1')
        r = page.evaluate(WORKER_HARNESS)
        check(r['unconfigured']['status'] == 500 and 'not fully configured' in r['unconfigured']['body'], 'missing secrets → 500 without naming values')
        check(r['badOrigin']['status'] == 403 and r['badOrigin']['acao'] is None, 'disallowed browser origin → 403')
        check(r['preflight']['status'] == 204 and r['preflight']['acao'] == 'https://tailor.example.com', 'CORS preflight for allowed origin')
        check(r['noKey']['status'] == 401 and r['wrongKey']['status'] == 401, 'missing / wrong API key → 401')
        check(r['health']['status'] == 200 and 'tms_test_bot' in r['health']['body'], 'health check verifies bot (getMe + getChat)')
        check(r['notFound']['status'] == 404, 'unknown path → 404')
        check(r['backupOk']['status'] == 200 and '"messageId":42' in r['backupOk']['body'], 'valid backup forwarded → 200')
        sd = [c for c in r['calls'] if c['method'] == 'sendDocument']
        check(len(sd) == 2 and sd[0]['chat'] == '987654' and sd[0]['filename'] == 'TMS_Backup_2026-12-08_110000.json', 'sendDocument to fixed chat with timestamped filename')
        check('Test Shop' in sd[0]['caption'] and 'Customers 3' in sd[0]['caption'], 'caption has shop name + counts only')
        check(r['badJson']['status'] == 400 and r['notTms']['status'] == 400, 'invalid JSON / non-TMS payload rejected')
        check(r['tooBig']['status'] == 413, 'request size limit enforced (413)')
        import re as _re
        check(_re.fullmatch(r'TMS_Backup_\d{4}-\d{2}-\d{2}_\d{6}\.json', sd[1]['filename']) is not None, f"unsafe filename replaced ({sd[1]['filename']})")
        check(r['rate'][:10] == [200] * 10 and r['rate'][10:] == [429, 429], f"rate limiting after 10 req/min {r['rate']}")
        check(r['leak'] == 0, 'bot token never appears in any response body')
        ctx.close()

        print('\n2. App → Worker → Telegram integration (UI buttons)')
        ctx = browser.new_context(service_workers='block', accept_downloads=True)
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(BASE + '#/dashboard')
        page.wait_for_selector('.page h1')
        page.evaluate('localStorage.clear()')
        page.reload(); page.wait_for_selector('.page h1')
        page.evaluate("async () => { const m = await import('./src/services/customer.js'); m.createCustomer({ name: 'Telegram Test', phone: '0123456789' }); }")
        page.evaluate(INTEGRATION)
        page.goto(BASE + '#/backup?tab=telegram')
        page.wait_for_selector('#tg-form')
        page.check('#tg-form [name=enabled]')
        page.fill('#tg-ep', 'https://worker.test')
        page.fill('#tg-key', 'wrong-key')
        page.click('[data-tg=test]')
        expect(page.locator('.toast-error').last).to_contain_text('Invalid API key')
        check(True, 'Test Connection with wrong key shows friendly error')
        page.fill('#tg-key', 'app-key-123')
        page.click('#tg-form button[type=submit]')
        page.wait_for_timeout(300)
        page.click('[data-tg=test]')
        expect(page.locator('.toast-success').last).to_contain_text('shop_backup_bot')
        check(True, 'Test Connection succeeds and shows bot name')
        page.click('[data-tg=backup]')
        expect(page.locator('.toast-success').last).to_contain_text('Backup sent to Telegram', timeout=15000)
        sent = page.evaluate('window.__tgSent')
        check(len(sent) == 1 and sent[0]['json']['format'] == 'tms-backup' and sent[0]['json']['counts']['customers'] == 1, f"backup JSON delivered ({sent[0]['name']}, {sent[0]['size']} bytes)")
        st = page.evaluate("async () => { const db = await import('./src/services/storage.js'); return [db.getMeta().telegram.lastResult, !!db.getMeta().lastBackupAt, JSON.stringify(db.exportData()).includes('app-key-123')]; }")
        check(st[0] == 'success' and st[1], 'status panel: last result + last backup updated')
        check(st[2] is False, 'API key excluded from exported backup data')
        page.wait_for_timeout(300)
        txt = page.locator('#tg-panel').inner_text()
        check('Successful' in txt and 'Connected' in txt, 'Telegram status panel shows Connected / Successful')
        src = open('src/services/telegram-backup.js', encoding='utf-8').read() + open('src/components/telegram-panel.js', encoding='utf-8').read()
        check('TELEGRAM_BOT_TOKEN' not in src.replace('wrangler secret put TELEGRAM_BOT_TOKEN', ''), 'no bot token handling in frontend source')
        ctx.close()

        print('\n3. PWA installability + offline')
        ctx = browser.new_context(service_workers='allow', accept_downloads=True)
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(BASE)
        page.wait_for_selector('.page h1')
        page.evaluate("async () => { await navigator.serviceWorker.ready; }")
        page.wait_for_function("!!navigator.serviceWorker.controller", timeout=15000)
        page.reload(); page.wait_for_selector('.page h1')
        controlled = page.evaluate("!!navigator.serviceWorker.controller")
        check(controlled, 'service worker installed and controlling the page')
        cdp = ctx.new_cdp_session(page)
        inst = cdp.send('Page.getInstallabilityErrors')
        # Playwright contexts are always incognito; Chrome reports that as the only blocker
        # when manifest, icons, service worker and HTTPS/localhost requirements are all met.
        errs = [e['errorId'] for e in inst.get('installabilityErrors', []) if e['errorId'] != 'in-incognito']
        check(errs == [], f"Chrome installability criteria met (besides test-only incognito) {inst}")
        man = cdp.send('Page.getAppManifest')
        check(not man.get('errors'), 'manifest parses without errors')
        cdp.detach()
        ctx.set_offline(True)
        page.reload()
        page.wait_for_selector('.page h1')
        expect(page.locator('#net-badge')).to_contain_text('Offline')
        check(True, 'app shell loads offline; Offline badge shown')
        for r in ['customers', 'orders/new', 'production', 'reports', 'settings', 'backup']:
            page.goto(BASE + '#/' + r)
            page.wait_for_selector('.page h1')
        check(True, 'all modules navigable offline (lazy modules served from cache)')
        page.goto(BASE + '#/customers')
        page.click('[data-action=new]')
        page.fill('#customer-form [name=name]', 'Offline Customer')
        page.click('button[type=submit][form=customer-form]')
        page.wait_for_url('**/#/customers/*')
        check(True, 'customer created while offline')
        page.goto(BASE + '#/reports?r=monthly')
        page.wait_for_selector('.page h2.section-title')
        page.evaluate("async () => { const m = await import('./src/services/order.js'); const c = (await import('./src/services/storage.js')).getAll('customers')[0]; const ct = (await import('./src/services/storage.js')).getAll('clothingTypes')[0]; m.createOrder({customerId: c.id, items:[{clothingTypeId: ct.id, quantity:1, unitPrice: ct.basePrice}]}, {deposit:{amount: 10, method:'cash'}}); }")
        page.goto(BASE + '#/reports?r=monthly')
        page.wait_for_selector('canvas#r-chart')
        page.wait_for_timeout(500)
        has_chart = page.evaluate("!!window.Chart")
        check(has_chart, 'Chart.js loads offline from cache')
        inv = page.evaluate("async () => (await import('./src/services/storage.js')).getAll('invoices')[0].id")
        page.goto(BASE + f'#/invoices/{inv}')
        with page.expect_download(timeout=20000) as d:
            page.click('[data-action=pdf]')
        check(d.value.suggested_filename.endswith('.pdf'), 'PDF generation works offline')
        ctx.set_offline(False)
        ctx.close()

        print('\n4. Mobile layout & interactions (390×844, touch)')
        ctx = browser.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True, service_workers='block')
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(BASE + '#/dashboard')
        page.wait_for_selector('.page h1')
        check(page.locator('.bottom-nav').is_visible(), 'bottom navigation visible on mobile')
        box = page.locator('.sidebar').bounding_box()
        check(box['x'] + box['width'] <= 0, 'sidebar hidden off-canvas on mobile')
        heights = page.eval_on_selector_all('.bn-item', 'els => els.map(e => e.getBoundingClientRect().height)')
        check(min(heights) >= 44, f'bottom nav touch targets ≥ 44px ({min(heights):.0f}px)')
        labels = page.eval_on_selector_all('.bn-item span', 'els => els.map(e => e.textContent)')
        check(labels == ['Home', 'Customers', 'Orders', 'Payments', 'More'], f'bottom nav items {labels}')
        page.tap('#fab')
        page.wait_for_selector('.sheet .action-item')
        acts = page.locator('.sheet .action-item').all_inner_texts()
        check(all(a in ' '.join(acts) for a in ['New Customer', 'New Order', 'New Measurement', 'Record Payment']), 'FAB opens quick actions')
        page.locator('.sheet .action-item', has_text='New Customer').tap()
        page.wait_for_selector('#customer-form')
        mb = page.locator('.modal:has(#customer-form)').bounding_box()
        check(abs(mb['x']) < 1 and abs(mb['width'] - 390) < 2 and mb['y'] + mb['height'] >= 843, 'forms open as full-width bottom sheet')
        page.fill('#customer-form [name=name]', 'Mobile User')
        page.locator('button[type=submit][form=customer-form]').tap()
        page.wait_for_url('**/#/customers/*')
        page.goto(BASE + '#/customers'); page.wait_for_selector('.m-only .m-card')
        check(page.locator('.m-only .m-card').first.is_visible() and not page.locator('.d-only table').is_visible(), 'lists render as cards (not tables) on mobile')
        page.locator('.bn-item', has_text='More').tap()
        page.wait_for_selector('.more-grid')
        check(page.locator('.more-tile').count() == 12, 'More page lists all 12 modules')
        page.goto(BASE + '#/orders/new')
        page.wait_for_selector('.sticky-actions')
        check(page.locator('.sticky-actions button[type=submit]').is_visible(), 'sticky save bar on order form')
        ctx.close()

        print('\n5. Tablet layout (820×1180)')
        ctx = browser.new_context(viewport={'width': 820, 'height': 1180}, service_workers='block')
        page = ctx.new_page()
        page.goto(BASE + '#/dashboard'); page.wait_for_selector('.page h1')
        w = page.locator('.sidebar').bounding_box()['width']
        check(70 <= w <= 80, f'collapsed icon rail on tablet ({w:.0f}px)')
        page.click('#menu-btn')
        page.wait_for_timeout(300)
        w = page.locator('.sidebar').bounding_box()['width']
        check(w >= 250, 'menu button expands navigation on tablet')
        ctx.close()
        browser.close()

    if errors:
        print('\nJS ERRORS:', *errors, sep='\n  ')
        sys.exit(1)
    print(f'\nALL {passed} CHECKS PASSED')


if __name__ == '__main__':
    try:
        main()
    except AssertionError as e:
        print('\nFAILED:', e, *errors, sep='\n  ')
        sys.exit(1)
