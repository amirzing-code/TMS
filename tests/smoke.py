"""Smoke test: load every route at desktop and mobile sizes and fail on any JS error.

    python -m http.server 8765 --bind 127.0.0.1   (in another terminal)
    python tests/smoke.py [base_url]

Requires: pip install playwright (uses the locally installed Chrome via channel="chrome").
"""
import sys
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8765/'
ROUTES = ['dashboard', 'customers', 'measurements', 'orders', 'orders/new', 'production', 'catalog',
          'invoices', 'payments', 'expenses', 'reports', 'backup', 'settings', 'more']


def run():
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome', headless=True)
        for name, vp in [('desktop', {'width': 1366, 'height': 900}), ('mobile', {'width': 390, 'height': 844})]:
            ctx = browser.new_context(viewport=vp, service_workers='block')
            page = ctx.new_page()
            page.on('pageerror', lambda e, n=name: errors.append(f'[{n}] pageerror: {e}'))
            page.on('console', lambda m, n=name: m.type == 'error' and errors.append(f'[{n}] console: {m.text}'))
            page.goto(BASE + '#/dashboard')
            page.wait_for_selector('.page h1', timeout=10000)
            for r in ROUTES:
                page.goto(BASE + '#/' + r)
                page.wait_for_timeout(350)
                h1 = page.locator('.page h1').first.inner_text(timeout=5000)
                overflow = page.evaluate('document.documentElement.scrollWidth > window.innerWidth + 1')
                print(f'[{name}] {r:14s} -> {h1!r}{"  HORIZONTAL OVERFLOW" if overflow else ""}')
                if overflow:
                    errors.append(f'[{name}] horizontal overflow on {r}')
            ctx.close()
        browser.close()
    if errors:
        print('\nERRORS:')
        for e in errors:
            print(' ', e)
        sys.exit(1)
    print('\nOK — no errors')


if __name__ == '__main__':
    run()
