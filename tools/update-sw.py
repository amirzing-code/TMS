#!/usr/bin/env python3
"""Regenerate the service worker precache list and cache version.

Run from the project root before every deploy:

    python tools/update-sw.py

It lists every file the app needs offline (HTML, CSS, JS modules, vendor libraries,
fonts and icons) and sets CACHE_VERSION to a hash of their contents, so browsers pick
up the new version and users see the "A new version is available" prompt.
"""
import hashlib
import json
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
INCLUDE = ['index.html', 'styles.css', 'manifest.json']
DIRS = ['src', 'vendor', 'assets']
EXTS = {'.js', '.css', '.html', '.json', '.png', '.svg', '.woff2', '.ico'}


def collect():
    files = [ROOT / f for f in INCLUDE]
    for d in DIRS:
        files += [p for p in sorted((ROOT / d).rglob('*')) if p.is_file() and p.suffix in EXTS]
    return files


def main():
    files = collect()
    h = hashlib.sha256()
    for f in files:
        h.update(f.relative_to(ROOT).as_posix().encode())
        h.update(f.read_bytes())
    version = 'tms-' + h.hexdigest()[:10]
    urls = ['./'] + ['./' + f.relative_to(ROOT).as_posix() for f in files]
    sw_path = ROOT / 'service-worker.js'
    sw = sw_path.read_text(encoding='utf-8')
    block = (
        '// @generated-start\n'
        f"const CACHE_VERSION = '{version}';\n"
        f'const PRECACHE = {json.dumps(urls, indent=2)};\n'
        '// @generated-end'
    )
    sw = re.sub(r'// @generated-start.*?// @generated-end', lambda _: block, sw, flags=re.S)
    sw_path.write_text(sw, encoding='utf-8')
    print(f'{len(urls)} files precached, version {version}')


if __name__ == '__main__':
    main()
