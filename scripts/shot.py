import sys
from playwright.sync_api import sync_playwright
src, out, w = sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 1280
with sync_playwright() as p:
    import os
    b = p.chromium.launch(headless=True, executable_path=os.environ.get('CHROME_BIN') or None)
    pg = b.new_page(viewport={'width': w, 'height': 800}, device_scale_factor=2)
    pg.goto('file://' + src)
    pg.wait_for_load_state('networkidle')
    pg.screenshot(path=out, full_page=True)
    b.close()
print(out)
