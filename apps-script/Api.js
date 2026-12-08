/**
 * ============================================================
 * Artha API: lets the Artha app read this PRIVATE Sheet
 * ============================================================
 * This script runs as you, so it can read the Sheet while the Sheet stays
 * private. It answers only requests that carry your secret key, which lives in
 * this script's settings and on your own devices, never in the public code.
 *
 *   ?key=<key>                  → every tab Artha uses, as JSON
 *   ?key=<key>&sync=1           → runs the Gmail sync first, then the same
 *   &callback=<name>            → wraps the reply for the app (JSONP)
 *
 * Use the 💰 Artha menu in the Sheet:
 *   "Set up Artha connection" makes your key (once) and shows the link to open
 *   on each device. "Reset Artha key" replaces a key you think leaked.
 * ============================================================
 */

const ARTHA_APP_URL = 'https://chiragladha.github.io/artha/';

// Which tabs Artha reads, and how many columns of each (keeps the reply small)
function columnsFor_(name) {
  if (/^\d{4}$/.test(name)) return 6;   // year tabs: Month, Date, Name, Amount, Mode, Key
  if (name === '💳') return 12;          // card tab
  if (name === 'Petrol') return 9;
  return 0;
}

function doGet(e) {
  const p = (e && e.parameter) || {};
  const callback = /^[A-Za-z_$][\w$]{0,40}$/.test(p.callback || '') ? p.callback : null;
  const key = PropertiesService.getScriptProperties().getProperty('ARTHA_KEY');
  let body;
  if (!key) body = { ok: false, error: 'Artha API is not set up yet: in the Sheet, click 💰 Artha → Set up Artha connection' };
  else if (p.key !== key) body = { ok: false, error: 'Wrong key: open the latest connect link' };
  else {
    try {
      if (p.action === 'add') {
        body = { ok: true, added: addExpense_(p) };
      } else {
        const synced = p.sync === '1' ? syncLocked_() : undefined;
        body = { ok: true, at: new Date().toISOString(), tabs: readTabs_() };
        if (synced !== undefined) body.synced = synced;
      }
    } catch (err) {
      body = { ok: false, error: String(err && err.message || err) };
    }
  }

  const text = JSON.stringify(body);
  if (callback) {
    return ContentService.createTextOutput(callback + '(' + text + ')').setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(text).setMimeType(ContentService.MimeType.JSON);
}

// Runs the Gmail sync unless one is already running (the 15-minute trigger), so rows are never added twice
function syncLocked_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return false;
  try { syncGmailToSheet(); return true; } finally { lock.releaseLock(); }
}

// ── Add an expense from the app ──────────────────────────────
// ?action=add&cid=<id from the app>&date=YYYY-MM-DD&name=&amount=&mode=&cat=
// Writes one row to that year's tab (or the 💳 tab for card spends), in the same
// format as the Gmail sync. The same cid is never written twice, so the app can
// safely retry after a dropped connection.
function addExpense_(p) {
  const cid = String(p.cid || '');
  const date = String(p.date || '');
  const name = String(p.name || '').trim().slice(0, 120);
  const amount = Math.round(Number(p.amount) * 100) / 100;
  const mode = String(p.mode || 'UPI').trim().slice(0, 30);
  const cat = String(p.cat || '').trim().slice(0, 40);
  if (!/^[\w-]{6,40}$/.test(cid)) throw new Error('Missing entry id');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Date must look like 2026-12-08');
  if (!name) throw new Error('Name is empty');
  if (!(amount > 0) || amount > 10000000) throw new Error('Amount must be more than 0');

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);   // never interleave with a Gmail sync writing rows
  try {
    const props = PropertiesService.getScriptProperties();
    const done = JSON.parse(props.getProperty('ARTHA_ADDED_IDS') || '[]');
    if (done.indexOf(cid) !== -1) return 'already';

    const ss = sheet_();
    const [y, m, d] = date.split('-');
    if (/credit card/i.test(mode)) {
      writeCCEntries(ss, [{ date: date, name: name, amount: amount, mode: mode }]);
    } else {
      const tab = ss.getSheetByName(y);
      if (!tab) throw new Error('Your Sheet has no "' + y + '" tab yet: add one, then try again');
      // Same columns as the Gmail sync, plus your category in F ("Key") when you picked one
      writeExpenseRow_(tab, [getMonthName(parseInt(m, 10)), d + '/' + m, name, amount, mode, cat]);
    }

    done.push(cid);
    props.setProperty('ARTHA_ADDED_IDS', JSON.stringify(done.slice(-300)));
    return 'added';
  } finally {
    lock.releaseLock();
  }
}

// Writes right under your last entry, not below the empty rows that only have
// a "UPI" dropdown filled in (appendRow would skip past those to the very bottom).
function writeExpenseRow_(tab, row) {
  const last = tab.getLastRow();
  let target = last + 1;
  if (last > 1) {
    const names = tab.getRange(2, 2, last - 1, 2).getValues();   // columns B (date) and C (name)
    let lastUsed = 1;
    for (let i = names.length - 1; i >= 0; i--) {
      if (names[i][0] !== '' || names[i][1] !== '') { lastUsed = i + 2; break; }
    }
    target = lastUsed + 1;
  }
  const values = row[5] ? row : row.slice(0, 5);   // leave the Key column alone unless you picked a category
  tab.getRange(target, 1, 1, values.length).setValues([values]);
  return target;
}

function sheet_() {
  const id = PropertiesService.getScriptProperties().getProperty('ARTHA_SHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

// Each tab as { rows: [ { c: [ {v, f} | null, ... ] } ] }: v is the value, f how the Sheet shows it.
function readTabs_() {
  const ss = sheet_();
  const tz = ss.getSpreadsheetTimeZone();
  const out = {};
  ss.getSheets().forEach(sh => {
    const name = sh.getName();
    const cols = columnsFor_(name);
    const last = sh.getLastRow();
    if (!cols || !last) return;
    const range = sh.getRange(1, 1, last, Math.min(cols, sh.getMaxColumns()));
    const values = range.getValues();
    const shown = range.getDisplayValues();
    out[name] = {
      rows: values.map((row, i) => ({
        c: row.map((v, j) => {
          if (v === '' || v === null) return null;
          if (v instanceof Date) {
            const [y, m, d] = Utilities.formatDate(v, tz, 'yyyy,M,d').split(',').map(Number);
            return { v: 'Date(' + y + ',' + (m - 1) + ',' + d + ')', f: shown[i][j] };
          }
          return { v: v, f: shown[i][j] };
        })
      }))
    };
  });
  return out;
}

// ── Menu actions ─────────────────────────────────────────────
function setupArthaConnection() {
  const props = PropertiesService.getScriptProperties();
  props.setProperty('ARTHA_SHEET_ID', SpreadsheetApp.getActiveSpreadsheet().getId());
  if (!props.getProperty('ARTHA_KEY')) props.setProperty('ARTHA_KEY', newKey_());
  showConnectLink_();
}

function resetArthaKey() {
  const ui = SpreadsheetApp.getUi();
  const ok = ui.alert('Reset Artha key?', 'Every device will need the new connect link before it can sync again.', ui.ButtonSet.OK_CANCEL);
  if (ok !== ui.Button.OK) return;
  PropertiesService.getScriptProperties().setProperty('ARTHA_KEY', newKey_());
  showConnectLink_();
}

function newKey_() {
  return Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
}

function webAppUrl_() {
  // ARTHA_WEBAPP_URL comes from Config.js (kept out of the public repo); getUrl() is the fallback.
  if (typeof ARTHA_WEBAPP_URL === 'string' && ARTHA_WEBAPP_URL) return ARTHA_WEBAPP_URL;
  const url = ScriptApp.getService().getUrl();
  return url && /\/exec$/.test(url) ? url : '';
}

function showConnectLink_() {
  const key = PropertiesService.getScriptProperties().getProperty('ARTHA_KEY');
  const url = webAppUrl_();
  const ui = SpreadsheetApp.getUi();
  if (!url) {
    ui.alert('Artha is not deployed yet', 'The web app has no address yet. Deploy it (Deploy → New deployment → Web app), then try again.', ui.ButtonSet.OK);
    return;
  }
  // The part after # never leaves your device, so opening the link does not send the key to any server.
  const link = ARTHA_APP_URL + '#connect=' + encodeURIComponent(url) + '|' + key;
  const safe = link.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const html = HtmlService.createHtmlOutput(
    '<div style="font:14px/1.5 -apple-system,Segoe UI,Roboto,sans-serif">' +
    '<p>Open this link <b>once on each device</b> (laptop, phone). Artha connects itself.</p>' +
    '<p><a href="' + safe + '" target="_blank" style="font-weight:600">Open Artha and connect →</a></p>' +
    '<p style="color:#666">For your phone, copy it and send it to yourself privately. Anyone with this link can read your expenses.</p>' +
    '<textarea readonly onclick="this.select()" style="width:100%;height:90px;font:12px monospace">' + safe + '</textarea>' +
    '</div>'
  ).setWidth(460).setHeight(300);
  ui.showModalDialog(html, 'Connect Artha');
}
