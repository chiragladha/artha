#!/usr/bin/env python3
"""
Artha QC — run before every push.   python3 tests/qc.py

Serves the app locally, answers its Google Sheets requests with GENERATED data
(never real data: this repo is public), and drives a real browser through the
situations that have broken Artha before:

  S1  fresh browser: first sync, numbers match the source rows
  S2  existing user: saved data from older versions loads without a crash
  S3  Sheet unreachable: sync fails, previous data is kept, failure is visible
  S4  Sheet returns nothing: same as S3
  S5  engine.js missing (mixed versions): one refresh, then a visible banner
  S6  every page + key actions: add, re-categorise (survives re-sync), delete
  S7  phone width: nothing wider than the screen, bottom nav visible
  S8  engine unit checks (categoriser + forecast) in Node
  S9  private Sheet: connect link, wrong key, device not connected, SW never caches Sheet data
  S11 Gmail review: rows the Gmail sync wrote show on the dashboard; Fix renames and
      teaches the category, a likely duplicate of your own entry can be removed, ✓ keeps
  S12 messy Gmail review data or a drawing error never fails a sync or stops startup
  S10 quick add: saved to the Sheet once (retries never duplicate), offline entries wait and
      go later, expenses left on the device by older versions are sent once

Exit code 0 = all passed. Anything else = do not push.
Needs: pip install playwright (Chrome at $CHROME or Playwright's Chromium),
       Node, and chart.js (npm i --prefix tests chart.js@4.4.0, done automatically).
"""
import json, os, random, re, subprocess, sys, threading, time, datetime as dt
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from urllib.parse import unquote

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TESTS = os.path.join(ROOT, 'tests')
PORT = 8799
RESULTS = []
API_URL = 'https://script.google.com/macros/s/QC_TEST/exec'
API_KEY = 'qc-test-key-0123456789abcdef'
API_CFG = json.dumps({'url': API_URL, 'key': API_KEY})


def check(name, ok, detail=''):
    RESULTS.append((name, bool(ok), detail))
    print(('  PASS ' if ok else '  FAIL ') + name + (f'  ({detail})' if detail and not ok else ''))


# ── Fake data, shaped like the real Sheet ───────────────────────────────────
def build_fixture(today):
    rnd = random.Random(42)
    rows = []  # (date, name, amount, mode, category)
    d = dt.date(today.year - 1, 1, 1)
    while d <= today:
        if d.day == 1: rows.append((d, 'Rent', 12000, 'UPI', 'Rent'))
        if d.day == 2: rows.append((d, 'Credit Card Bill', rnd.randint(9000, 22000), 'UPI', 'Credit Card Spends'))
        if d.day == 5: rows.append((d, 'Mummy', 5000, 'UPI', 'Family'))
        if d.day == 8: rows.append((d, 'Spotify', 119, 'UPI', 'Tech'))
        if d.day == 10: rows.append((d, 'SIP', 2000, 'Bank - NACH', 'Investment'))
        for _ in range(rnd.randint(1, 3)):
            n, c, lo, hi = rnd.choice([('Lunch', 'Food', 90, 260), ('Dinner', 'Food', 120, 400), ('Zomato', 'Food', 180, 550),
                                       ('Coffee', 'Food', 60, 220), ('Uber', 'Travel', 70, 350), ('Metro', 'Travel', 30, 60),
                                       ('Blinkit', 'Food', 150, 700), ('Laundry', 'Lifestyle', 80, 200)])
            rows.append((d, n, rnd.randint(lo, hi), 'UPI', c))
        if rnd.random() < 0.03:
            rows.append((d, rnd.choice(['Shoes', 'Trip', 'Phone Cover', 'Concert']), rnd.randint(2500, 9000), 'UPI', 'Lifestyle'))
        d += dt.timedelta(days=1)
    # Rows the Gmail sync wrote today (see REVIEW below); "Lunch" 245 is the same spend typed by hand
    rows.append((today, 'Lunch', 245, 'UPI', 'Food'))
    rows.append((today, '7308080808', 159, 'UPI', ''))
    rows.append((today, 'HUNGERBOX PVT', 245, 'UPI', ''))

    def year_table(y):
        out = [{'c': [{'v': 'Month'}, {'v': 'Date'}, {'v': 'Name '}, {'v': 'Amount '}, {'v': 'Mode'}, {'v': 'Key'}]}]
        for (dd, n, a, m, c) in rows:
            if dd.year == y:
                out.append({'c': [{'v': dd.strftime('%B')}, {'v': dd.strftime('%d/%m')}, {'v': n}, {'v': a, 'f': f'{a:,}'}, {'v': m}, {'v': c}]})
        return {'cols': [{}] * 6, 'rows': out}

    cc = [{'c': [None, {'v': 'Date'}, {'v': 'Expense'}, {'v': 'Amount'}, {'v': 'Card'}, {'v': 'Paid By/To'}, {'v': 'Status'},
                 {'v': 'Due Date'}, {'v': 'Due In Days'}, {'v': 'Month'}, {'v': 'Payment Date'}, {'v': 'Categorise Bucket'}]}]
    for i in range(6):
        cd = today - dt.timedelta(days=3 + i * 4)
        cc.append({'c': [None, {'v': f'Date({cd.year},{cd.month - 1},{cd.day})', 'f': cd.strftime('%d/%m')}, {'v': 'Swiggy'},
                         {'v': 300 + i * 50}, {'v': 'TestCard'}, {'v': 'Me'}, {'v': 'Not Paid'}, None, None,
                         {'v': int(cd.strftime('%Y%m'))}, None, {'v': 'Food'}]})
    tables = {str(today.year - 1): year_table(today.year - 1), str(today.year): year_table(today.year),
              '💳': {'cols': [{}] * 12, 'rows': cc}}
    return rows, tables


def month_total(rows, y, m):
    return sum(a for (d, _, a, _, _) in rows if d.year == y and d.month == m)


# ── Local server ────────────────────────────────────────────────────────────
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


def serve():
    httpd = ThreadingHTTPServer(('127.0.0.1', PORT), partial(Quiet, directory=ROOT))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


def chartjs_source():
    path = os.path.join(TESTS, 'node_modules', 'chart.js', 'dist', 'chart.umd.js')
    if not os.path.exists(path):
        subprocess.run(['npm', 'i', '--silent', '--prefix', TESTS, 'chart.js@4.4.0'], check=True)
    return open(path).read()


# ── Browser scenarios ───────────────────────────────────────────────────────
def main():
    from playwright.sync_api import sync_playwright
    today = dt.date.today()
    rows, tables = build_fixture(today)
    chartjs = chartjs_source()
    httpd = serve()
    base = f'http://127.0.0.1:{PORT}/index.html'
    sheet_mode = {'v': 'ok'}  # ok | down | empty
    api_calls = []
    added = {}  # cid -> row written by action=add (stands in for Api.js addExpense_)
    y = str(today.year)
    review = [  # stands in for Api.js pendingReview_
        {'rid': 'r1', 'tab': y, 'date': today.isoformat(), 'name': '7308080808', 'amount': 159, 'mode': 'UPI', 'cat': '', 'status': 'new'},
        {'rid': 'r2', 'tab': y, 'date': today.isoformat(), 'name': 'HUNGERBOX PVT', 'amount': 245, 'mode': 'UPI', 'cat': 'Food', 'status': 'new'},
        {'rid': 'r3', 'tab': '💳', 'date': today.isoformat(), 'name': 'AMAZON PAY', 'amount': 899, 'mode': 'Credit Card', 'cat': '', 'status': 'new'},
    ]
    review_calls = []

    def api(route):  # stands in for artha-api.gs
        url = route.request.url
        api_calls.append(url)
        cb = re.search(r'callback=([^&]+)', url).group(1)
        key = unquote(re.search(r'key=([^&]+)', url).group(1)) if 'key=' in url else ''
        if sheet_mode['v'] == 'down':
            return route.fulfill(status=500, body='down')
        if key != API_KEY:
            body = {'ok': False, 'error': 'Wrong key: open the latest connect link'}
        elif 'action=review' in url:
            q = {k: unquote(v.replace('+', ' ')) for k, v in re.findall(r'[?&]([^=&]+)=([^&]*)', url)}
            review_calls.append(q)
            item = next((r for r in review if r['rid'] == q['rid']), None)
            if not item:
                body = {'ok': False, 'error': 'That review item is gone (already reviewed?)'}
            else:
                rows_y = tables[item['tab']]['rows'] if item['tab'] in tables else []
                match = [r for r in rows_y if r['c'][2] and r['c'][2].get('v') == item['name'] and r['c'][3] and float(r['c'][3]['v']) == float(item['amount'])]
                if q.get('do') == 'remove':
                    for r in match[:1]: rows_y.remove(r)
                    item['status'] = 'removed'
                else:
                    if q.get('name') and match: match[0]['c'][2] = {'v': q['name']}
                    if q.get('cat') and match: match[0]['c'][5] = {'v': q['cat']}   # the Key lookup now resolves
                    item['status'] = 'kept'
                body = {'ok': True, 'review': item['status']}
        elif 'action=add' in url:
            q = {k: unquote(v.replace('+', ' ')) for k, v in re.findall(r'[?&]([^=&]+)=([^&]*)', url)}
            if q['cid'] in added:
                body = {'ok': True, 'added': 'already'}
            else:
                y, m, d = q['date'].split('-')
                tab = tables.setdefault(y, {'cols': [{}] * 6, 'rows': [{'c': [{'v': 'Month'}, {'v': 'Date'}, {'v': 'Name '}, {'v': 'Amount '}, {'v': 'Mode'}, {'v': 'Key'}]}]})
                if 'credit card' not in q['mode'].lower():
                    tab['rows'].append({'c': [{'v': 'x'}, {'v': f'{d}/{m}'}, {'v': q['name']}, {'v': float(q['amount'])}, {'v': q['mode']}, {'v': q['cat']} if q['cat'] else None]})
                added[q['cid']] = q
                body = {'ok': True, 'added': 'added'}
        else:
            body = {'ok': True, 'tabs': tables if sheet_mode['v'] == 'ok' else {},
                    'review': [{k: v for k, v in r.items() if k != 'status'} for r in review if r['status'] == 'new']}
        route.fulfill(status=200, content_type='application/javascript', body=f'{cb}({json.dumps(body)})')

    with sync_playwright() as p:
        chrome = os.environ.get('CHROME') or next((c for c in ['/usr/bin/google-chrome', '/usr/bin/chromium'] if os.path.exists(c)), None)
        browser = p.chromium.launch(executable_path=chrome, args=['--no-sandbox']) if chrome else p.chromium.launch()

        def new_page(viewport=(1400, 950), block_engine=False):
            ctx = browser.new_context(viewport={'width': viewport[0], 'height': viewport[1]}, service_workers='block')
            ctx.route(re.compile(r'https://script\.google\.com/.*'), api)
            ctx.route(re.compile(r'https://docs\.google\.com/.*'), lambda r: r.fulfill(status=403, body='private'))
            ctx.route(re.compile(r'https://cdn\.jsdelivr\.net/.*'), lambda r: r.fulfill(status=200, content_type='application/javascript', body=chartjs))
            ctx.route(re.compile(r'https://(fonts\.googleapis|fonts\.gstatic|accounts\.google)\.com/.*'), lambda r: r.fulfill(status=200, body=''))
            if block_engine:
                ctx.route(re.compile(r'.*/engine\.js.*'), lambda r: r.fulfill(status=404, body=''))
            pg = ctx.new_page()
            errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' and '404' not in m.text else None)
            pg.add_init_script('window.__QC__ = true;')
            return ctx, pg, errs

        def sync(pg):
            pg.evaluate('Chart.defaults.animation = false')
            ok = pg.evaluate('importFromSheets()')
            pg.wait_for_timeout(200)
            return ok

        def num(text):
            return int(re.sub(r'[^\d]', '', text) or 0)

        cur_total = month_total(rows, today.year, today.month)

        print('S1 fresh browser')
        ctx, pg, errs = new_page()
        pg.goto(base); pg.evaluate('localStorage.clear()'); pg.reload(); pg.wait_for_timeout(500)
        check('S9 not connected: says so instead of syncing', 'Not connected' in pg.inner_text('#sync-status'))
        from urllib.parse import quote
        pg.goto(base + '#connect=' + quote(API_URL, safe='') + '|' + API_KEY); pg.wait_for_timeout(800)
        check('S9 connect link stores the connection', pg.evaluate("JSON.parse(localStorage.getItem('artha_api') || 'null')") == json.loads(API_CFG))
        check('S9 connect link removes the key from the address bar', '#connect' not in pg.url)
        # iPhone home-screen app: the link is pasted into Settings instead of opened
        pg.evaluate("localStorage.removeItem('artha_api')")
        pg.evaluate("navigateTo('settings')")
        pg.fill('#api-url', 'https://chiragladha.github.io/artha/#connect=' + quote(API_URL, safe='') + '|' + API_KEY)
        pg.evaluate("saveConnection()"); pg.wait_for_timeout(300)
        check('S9 pasting the whole connect link in Settings connects', pg.evaluate("JSON.parse(localStorage.getItem('artha_api') || 'null')") == json.loads(API_CFG))
        check('S9 pasted link: key not left on screen', API_KEY not in pg.input_value('#api-url') and pg.input_value('#api-key') == '')
        check('S1 first sync succeeds', sync(pg) is True)
        n_expected = len(rows)
        n_got = pg.evaluate("transactions.filter(t => String(t.source).startsWith('sheets_')).length")
        check('S1 every source row imported', n_got == n_expected, f'{n_got} vs {n_expected}')
        pg.evaluate("navigateTo('dashboard')"); pg.wait_for_timeout(300)
        shown = num(pg.inner_text('#stat-total'))
        check('S1 dashboard total = source rows for this month', shown == cur_total, f'{shown} vs {cur_total}')
        check('S1 dashboard is not Rs 0', shown > 0)
        check('S1 Family category present', pg.evaluate("transactions.some(t => t.category === 'Family')"))
        check('S1 card tab imported with year', pg.evaluate("ccTransactions.filter(t=>t.source==='sheets_cc').every(t => /^\\d{4}-\\d{2}-\\d{2}$/.test(t.date))"))
        check('S1 no page errors', not errs, '; '.join(errs[:3]))
        saved_state = pg.evaluate('JSON.stringify(Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)])))')
        ctx.close()

        print('S2 existing user with data saved by older versions')
        legacy = {  # shapes written by v1/v2 of app.js
            'artha_keywords': json.dumps({'Food': ['lunch', 'hotel', 'zomato'], 'Travel': ['uber'], 'Tech': ['phone', 'prime'], 'Rent': ['rent', 'gas', 'pg']}),
            'artha_transactions': json.dumps([{'id': 'old1', 'date': today.replace(day=1).isoformat(), 'name': 'Lunch', 'amount': 250, 'mode': 'UPI', 'category': 'Food', 'source': 'sheets_' + str(today.year)}]),
            'artha_cc_transactions': json.dumps([{'id': 'c1', 'date': '2026-02-10', 'expense': 'Amazon Annual', 'amount': 1499, 'card': 'Millennia', 'status': 'Not Paid', 'dueDate': '2026-03-10'}]),
            'artha_last_sync': json.dumps(dt.datetime.now().isoformat()),
            'artha_api': API_CFG,
        }
        legacy_tx = json.loads(legacy['artha_transactions'])
        legacy_tx += [  # added in Artha before quick add: lived only on the device
            {'id': 'man1recent', 'date': today.isoformat(), 'name': 'QC Talab', 'amount': 20, 'mode': 'UPI', 'category': 'Others', 'notes': '', 'source': 'manual'},
            {'id': 'man2old', 'date': (today - dt.timedelta(days=90)).isoformat(), 'name': 'QC Old Manual', 'amount': 55, 'mode': 'Cash', 'category': 'Others', 'notes': '', 'source': 'manual'},
        ]
        legacy['artha_transactions'] = json.dumps(legacy_tx)
        for label, state in [('v1/v2 saved data', legacy), ('data saved by this version', json.loads(saved_state))]:
            ctx, pg, errs = new_page()
            pg.goto(base)
            pg.evaluate('s => { localStorage.clear(); for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }', state)
            pg.reload(); pg.wait_for_timeout(1000)
            sub = pg.inner_text('#dashboard-subtitle')
            check(f'S2 {label}: app starts (subtitle set by code)', sub != 'February 2026' and sub.strip() != '', sub)
            check(f'S2 {label}: month menu filled', pg.evaluate("document.getElementById('dashboard-month-select').options.length > 0"))
            check(f'S2 {label}: no page errors', not errs, '; '.join(errs[:3]))
            if label.startswith('v1'):
                pg.wait_for_timeout(1500)
                check('S10 device-only expense from last 30 days sent to Sheet once', 'man1recent' in added and pg.evaluate("transactions.find(t => t.id === 'man1recent').sent === true"))
                check('S10 older device-only expense left alone', 'man2old' not in added and pg.evaluate("transactions.some(t => t.id === 'man2old' && t.source === 'manual')"))
                pg.reload(); pg.wait_for_timeout(1500)
                check('S10 device-only expenses sent only once (after reload)', sum(1 for c in added if c == 'man1recent') == 1 and pg.evaluate("transactions.filter(t => t.id === 'man1recent').length") == 1)
            ctx.close()

        print('S3/S4 Sheet unreachable or empty')
        for mode in ['down', 'empty']:
            ctx, pg, errs = new_page()
            pg.goto(base)
            pg.evaluate('s => { localStorage.clear(); for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }', json.loads(saved_state))
            pg.reload(); pg.wait_for_timeout(600)
            before = pg.evaluate('transactions.length')
            sheet_mode['v'] = mode
            pg.evaluate('Chart.defaults.animation = false')
            ok = pg.evaluate('importFromSheets()')
            sheet_mode['v'] = 'ok'
            after = pg.evaluate('transactions.length')
            stored = pg.evaluate("JSON.parse(localStorage.getItem('artha_transactions')).length")
            check(f'S3 sheet {mode}: sync reports failure', ok is False)
            check(f'S3 sheet {mode}: data kept in memory and storage', before == after == stored, f'{before}/{after}/{stored}')
            check(f'S3 sheet {mode}: failure shown to user', 'failed' in pg.inner_text('#sheets-import-status').lower())
            real = [e for e in errs if 'Timeout' not in e and 'Failed to load resource' not in e]  # the simulated outage itself
            check(f'S3 sheet {mode}: no page errors', not real, '; '.join(real[:3]))
            ctx.close()

        print('S9 wrong key')
        ctx, pg, errs = new_page()
        pg.goto(base)
        pg.evaluate('s => { localStorage.clear(); for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }', json.loads(saved_state))
        pg.evaluate("u => localStorage.setItem('artha_api', JSON.stringify({url: u, key: 'wrong-key-wrong-key-123'}))", API_URL)
        pg.reload(); pg.wait_for_timeout(600)
        before = pg.evaluate('transactions.length')
        ok = pg.evaluate('importFromSheets()')
        check('S9 wrong key: sync fails and data is kept', ok is False and pg.evaluate('transactions.length') == before)
        check('S9 wrong key: tells the user why', 'key' in pg.inner_text('#sheets-import-status').lower())
        ctx.close()
        sw = open(os.path.join(ROOT, 'sw.js')).read()
        check('S9 service worker never caches Sheet data', "script.google.com" in sw and 'never cached' in sw)
        check('S9 no Sheet ID or key in public files', not re.search(r'1L22_p2ZHMus', ''.join(open(os.path.join(ROOT, f)).read() for f in ['app.js', 'index.html', 'engine.js', 'apps-script/Api.js', 'apps-script/Mail.js', 'apps-script/OnEdit.js'])))

        print('S5 engine.js missing')
        ctx, pg, errs = new_page(block_engine=True)
        loads = []
        pg.on('load', lambda: loads.append(1))
        pg.goto(base); pg.wait_for_timeout(2500)
        check('S5 refreshes once, not in a loop', len(loads) <= 2, f'{len(loads)} loads')
        check('S5 shows the error banner', pg.locator('#artha-error').count() == 1)
        ctx.close()

        print('S6 every page and key actions')
        ctx, pg, errs = new_page()
        pg.goto(base); pg.evaluate('c => { localStorage.clear(); localStorage.setItem("artha_api", c); }', API_CFG); pg.reload(); pg.wait_for_timeout(600)
        sync(pg)
        for page in ['dashboard', 'transactions', 'analytics', 'creditcards', 'petrol', 'owed', 'settings']:
            pg.evaluate(f"navigateTo('{page}')"); pg.wait_for_timeout(250)
            check(f'S6 page {page} renders', pg.evaluate(f"document.getElementById('page-{page}').classList.contains('active')"))
        pg.evaluate("navigateTo('dashboard')")
        pg.evaluate("openAddModal()")
        pg.fill('#add-name', 'QC Coffee'); pg.fill('#add-amount', '123')
        pg.evaluate("saveExpense(new Event('submit'))")
        check('S6 add expense', pg.evaluate("transactions.some(t => t.name === 'QC Coffee' && t.amount === 123)"))
        tid = pg.evaluate("transactions.find(t => t.name === 'Laundry').id")
        pg.evaluate(f"updateCategory('{tid}', 'Experience')")
        sync(pg)
        check('S6 re-categorise survives re-sync', pg.evaluate("transactions.filter(t => t.name === 'Laundry').every(t => t.category === 'Experience')"))
        check('S6 Add Expense form saves to the Sheet', any(v['name'] == 'QC Coffee' for v in added.values()))
        check('S6 added expense shows once after re-sync', pg.evaluate("transactions.filter(t => t.name === 'QC Coffee').length") == 1)
        pg.evaluate("window.confirm = () => true")
        qid = pg.evaluate("transactions.find(t => t.name === 'QC Coffee').id")
        pg.evaluate(f"deleteTxn('{qid}')")
        check('S6 delete expense', not pg.evaluate("transactions.some(t => t.name === 'QC Coffee')"))
        check('S6 no page errors', not errs, '; '.join(errs[:3]))
        ctx.close()

        print('S10 quick add')
        ctx, pg, errs = new_page()
        pg.goto(base); pg.evaluate('c => { localStorage.clear(); localStorage.setItem("artha_api", c); }', API_CFG); pg.reload(); pg.wait_for_timeout(600)
        sync(pg)
        pg.click('#fab-add'); pg.wait_for_timeout(200)
        check('S10 + button opens quick add', pg.evaluate("document.getElementById('modal-quick').classList.contains('open')"))
        check('S10 suggests your frequent names', pg.locator('#qa-suggest .qa-chip').count() > 0)
        check('S10 save disabled until amount and name', pg.evaluate("document.getElementById('qa-save').disabled"))
        pg.fill('#qa-amount', '1,234.567'); pg.dispatch_event('#qa-amount', 'input')
        check('S10 amount cleaned (digits, 2 decimals)', pg.input_value('#qa-amount') == '1234.56', pg.input_value('#qa-amount'))
        pg.fill('#qa-amount', '180'); pg.dispatch_event('#qa-amount', 'input')
        pg.fill('#qa-name', 'QC Zomato'); pg.dispatch_event('#qa-name', 'input')
        check('S10 category guessed as you type', pg.evaluate("qa.cat") == 'Food', str(pg.evaluate('qa.cat')))
        pg.click('#qa-save'); pg.wait_for_timeout(800)
        check('S10 shows in Artha at once', pg.evaluate("transactions.some(t => t.name === 'QC Zomato' && t.amount === 180)"))
        check('S10 sent to the Sheet', pg.evaluate("transactions.find(t => t.name === 'QC Zomato').sent === true") and any(v['name'] == 'QC Zomato' for v in added.values()))
        sync(pg)
        check('S10 after sync: exactly one row, read back from the Sheet', pg.evaluate("transactions.filter(t => t.name === 'QC Zomato').length") == 1
              and pg.evaluate("String(transactions.find(t => t.name === 'QC Zomato').source).startsWith('sheets_')"))
        # Picking a category is remembered and written to the Key column
        pg.click('#fab-add'); pg.fill('#qa-amount', '75'); pg.dispatch_event('#qa-amount', 'input')
        pg.fill('#qa-name', 'QC Chai Tapri'); pg.dispatch_event('#qa-name', 'input')
        pg.evaluate("qaPickCat('Experience')"); pg.click('#qa-save'); pg.wait_for_timeout(800)
        check('S10 picked category sent as Key', any(v['name'] == 'QC Chai Tapri' and v['cat'] == 'Experience' for v in added.values()))
        sync(pg)
        check('S10 picked category kept after sync', pg.evaluate("transactions.find(t => t.name === 'QC Chai Tapri').category") == 'Experience')
        # Offline / Sheet down: entry waits, is never lost, and goes on the next sync
        sheet_mode['v'] = 'down'
        pg.click('#fab-add'); pg.fill('#qa-amount', '40'); pg.dispatch_event('#qa-amount', 'input')
        pg.fill('#qa-name', 'QC Offline Chai'); pg.dispatch_event('#qa-name', 'input'); pg.click('#qa-save'); pg.wait_for_timeout(800)
        check('S10 Sheet down: entry kept on device, marked unsent', pg.evaluate("transactions.some(t => t.name === 'QC Offline Chai' && t.sent === false)"))
        ok = pg.evaluate('importFromSheets()')
        check('S10 Sheet down: unsent entry survives a failed sync', pg.evaluate("transactions.some(t => t.name === 'QC Offline Chai')"))
        sheet_mode['v'] = 'ok'
        pg.evaluate('sendPendingQuickAdds()'); pg.wait_for_timeout(800); sync(pg)
        check('S10 back online: sent and shown exactly once', pg.evaluate("transactions.filter(t => t.name === 'QC Offline Chai').length") == 1
              and sum(1 for v in added.values() if v['name'] == 'QC Offline Chai') == 1)
        # A retry of an entry the Sheet already has must not add it twice
        before = len([v for v in added.values()])
        cid = next(c for c, v in added.items() if v['name'] == 'QC Zomato')
        pg.evaluate("c => apiCall({action:'add', cid:c, date:'%s', name:'QC Zomato', amount:180, mode:'UPI', cat:''})" % today.isoformat(), cid)
        check('S10 retry with the same id adds nothing', len(added) == before)
        real = [e for e in errs if 'Failed to load resource' not in e]
        check('S10 no page errors', not real, '; '.join(real[:3]))
        ctx.close()

        print('S7 phone width')
        ctx, pg, errs = new_page(viewport=(390, 844))
        pg.goto(base); pg.evaluate('c => { localStorage.clear(); localStorage.setItem("artha_api", c); }', API_CFG); pg.reload(); pg.wait_for_timeout(600)
        sync(pg)
        for page in ['dashboard', 'transactions', 'analytics', 'creditcards', 'settings']:
            pg.evaluate(f"navigateTo('{page}')"); pg.wait_for_timeout(250)
            wide = pg.evaluate('document.documentElement.scrollWidth - window.innerWidth')
            check(f'S7 {page}: no sideways scrolling', wide <= 1, f'{wide}px too wide')
        check('S7 bottom nav visible', pg.locator('.mobile-nav').first.is_visible() if pg.locator('.mobile-nav').count() else False)
        pg.evaluate("navigateTo('dashboard')"); pg.wait_for_timeout(200)
        fab = pg.locator('#fab-add').bounding_box(); nav = pg.locator('.mobile-nav').first.bounding_box()
        check('S7 + button visible above the bottom nav', fab and nav and fab['y'] + fab['height'] <= nav['y'])
        pg.screenshot(path=os.path.join(TESTS, 'qc-phone.png'))
        pg.click('#fab-add'); pg.fill('#qa-amount', '180'); pg.dispatch_event('#qa-amount', 'input')
        pg.fill('#qa-name', 'Zomato'); pg.dispatch_event('#qa-name', 'input'); pg.wait_for_timeout(300)
        wide = pg.evaluate('document.documentElement.scrollWidth - window.innerWidth')
        check('S7 quick add: no sideways scrolling', wide <= 1, f'{wide}px too wide')
        box = pg.locator('#qa-save').bounding_box()
        check('S7 quick add: Add button on screen', box and box['y'] + box['height'] <= 844)
        pg.screenshot(path=os.path.join(TESTS, 'qc-phone-quickadd.png'))
        ctx.close()

        print('S11 Gmail review')
        ctx, pg, errs = new_page()
        pg.goto(base); pg.evaluate('c => { localStorage.clear(); localStorage.setItem("artha_api", c); }', API_CFG); pg.reload(); pg.wait_for_timeout(600)
        sync(pg); pg.evaluate("navigateTo('dashboard')"); pg.wait_for_timeout(300)
        check('S11 review card shows on the dashboard', pg.is_visible('#review-card') and pg.locator('#review-card .rv-item').count() == 3)
        check('S11 likely duplicate flagged', 'you added' in pg.inner_text('#review-card') and 'Lunch' in pg.inner_text('#review-card'))
        check('S11 card spend has no Fix (reviewed in Artha only)', pg.evaluate("reviewItems().filter(x => x.tab === '💳').length") == 1)
        pg.evaluate("reviewFix('r1')"); pg.wait_for_timeout(100)
        check('S11 Fix clears a bank code so you can type a real name', pg.input_value('#rv-name') == '')
        pg.evaluate("reviewPickCat('r1', 'Food')"); pg.fill('#rv-name', 'QC Chai')
        pg.evaluate("reviewSaveFix('r1')"); pg.wait_for_timeout(800)
        call = next((c for c in review_calls if c['rid'] == 'r1'), {})
        check('S11 Fix sends new name and pinned category', call.get('name') == 'QC Chai' and call.get('cat') == 'Food' and call.get('pin') == '1', str(call))
        check('S11 Fix renames the row in Artha at once', pg.evaluate("transactions.some(t => t.name === 'QC Chai' && t.amount === 159 && t.category === 'Food')"))
        pg.evaluate("window.confirm = () => true"); pg.evaluate("reviewRemove('r2')"); pg.wait_for_timeout(800)
        check('S11 Remove clears the Gmail duplicate, keeps yours', not pg.evaluate("transactions.some(t => t.name === 'HUNGERBOX PVT')")
              and pg.evaluate(f"transactions.some(t => t.name === 'Lunch' && t.amount === 245 && t.date === '{today.isoformat()}')"))
        pg.evaluate("reviewKeep('r3')"); pg.wait_for_timeout(800)
        check('S11 card hides when everything is reviewed', not pg.is_visible('#review-card'))
        sync(pg)
        check('S11 after sync: review stays done, fixes came back from the Sheet', not pg.is_visible('#review-card')
              and pg.evaluate("transactions.filter(t => t.name === 'QC Chai').length") == 1 and not pg.evaluate("transactions.some(t => t.name === 'HUNGERBOX PVT')"))
        check('S11 no page errors', not errs, '; '.join(errs[:3]))
        # Messy items from the real Gmail log must never break the dashboard or the sync
        review.extend([
            {'rid': 'w1', 'tab': y, 'date': today.isoformat(), 'name': 7308080808, 'amount': '159', 'mode': None, 'cat': None, 'status': 'new'},
            {'rid': 'w2', 'tab': y, 'date': today.isoformat(), 'name': None, 'amount': None, 'status': 'new'},
            {'rid': 'w3', 'tab': y, 'name': 'No date', 'amount': 10, 'status': 'new'},
        ])
        ok = sync(pg)
        check('S12 messy review items: sync still succeeds', ok is True)
        check('S12 messy review items: dashboard still drawn', num(pg.inner_text('#stat-total')) > 0)
        pg.reload(); pg.wait_for_timeout(1200)
        check('S12 messy review items: app starts and draws after reload', num(pg.inner_text('#stat-total')) > 0)
        check('S12 no page errors', not [e for e in errs if 'could not draw' not in e.lower()], '; '.join(errs[:3]))
        pg.evaluate("renderReviewInner = () => { throw new Error('boom') }; renderReview()")
        check('S12 a review card crash is contained', pg.evaluate("document.getElementById('review-card').hidden") is True)
        for r in review:
            if r['rid'].startswith('w'): r['status'] = 'kept'
        ctx.close()

        pg_ctx, pg, errs = new_page()
        pg.goto(base); pg.evaluate('c => { localStorage.clear(); localStorage.setItem("artha_api", c); }', API_CFG); pg.reload(); pg.wait_for_timeout(600); sync(pg)
        pg.evaluate("navigateTo('dashboard')"); pg.wait_for_timeout(400)
        pg.screenshot(path=os.path.join(TESTS, 'qc-desktop.png'))
        pg_ctx.close()
        browser.close()
    httpd.shutdown()

    print('S8 engine unit checks')
    r = subprocess.run(['node', os.path.join(TESTS, 'engine.test.js')], capture_output=True, text=True)
    for line in r.stdout.strip().splitlines():
        print('  ' + line)
    check('S8 engine unit checks', r.returncode == 0, r.stderr.strip()[:300])

    failed = [n for n, ok, _ in RESULTS if not ok]
    print(f'\n{len(RESULTS) - len(failed)}/{len(RESULTS)} passed' + (f' — FAILED: {", ".join(failed)}' if failed else ' — OK to push'))
    print('Screenshots: tests/qc-desktop.png, tests/qc-phone.png (look at them).')
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
