/**
 * ============================================================
 * Artha API: lets the Artha app read your PRIVATE Google Sheet
 * ============================================================
 * The script runs as you, so it can read your Sheet while the Sheet stays
 * "Restricted". The app may only read it with your secret key, which lives in
 * this script's settings and on your own devices, never in the public code.
 *
 * SETUP (once, about 3 minutes)
 * 1. Go to script.google.com → New project. Name it "Artha API".
 * 2. Paste this whole file. Put your Sheet's ID in SHEET_ID below. Save.
 * 3. Run the function `setup` (top bar). Google asks you to authorise:
 *    Review permissions → your account → Allow.
 * 4. Deploy → New deployment → ⚙ Select type: Web app
 *      Execute as: Me
 *      Who has access: Anyone      (the secret key protects it)
 *    → Deploy.
 * 5. Run the function `showConnectLink`, then open View → Logs (or Execution log).
 *    Open that link once on each device (laptop, phone). Artha connects itself.
 *
 * Lost the key or think it leaked? Run `setup` again: the old key stops working,
 * then run `showConnectLink` and open the new link on your devices.
 * After editing this code: Deploy → Manage deployments → ✏ → Version: New → Deploy.
 * ============================================================
 */

const SHEET_ID = 'PASTE_YOUR_SHEET_ID_HERE';   // from the Sheet's URL: /spreadsheets/d/<ID>/edit
const APP_URL = 'https://chiragladha.github.io/artha/';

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
  if (!key) body = { ok: false, error: 'Artha API is not set up yet: run setup' };
  else if (p.key !== key) body = { ok: false, error: 'Wrong key: open the latest connect link' };
  else body = { ok: true, at: new Date().toISOString(), tabs: readTabs_() };

  const text = JSON.stringify(body);
  if (callback) {
    return ContentService.createTextOutput(callback + '(' + text + ')').setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(text).setMimeType(ContentService.MimeType.JSON);
}

// Each tab as { rows: [ { c: [ {v, f} | null, ... ] } ] }: v is the value, f how the Sheet shows it.
function readTabs_() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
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

function setup() {
  if (SHEET_ID.indexOf('PASTE') === 0) throw new Error('Put your Sheet ID in SHEET_ID first.');
  SpreadsheetApp.openById(SHEET_ID).getName();   // checks access and triggers the permission prompt
  const key = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
  PropertiesService.getScriptProperties().setProperty('ARTHA_KEY', key);
  Logger.log('New key saved. Now deploy as a web app (step 4), then run showConnectLink.');
}

function showConnectLink() {
  const key = PropertiesService.getScriptProperties().getProperty('ARTHA_KEY');
  const url = ScriptApp.getService().getUrl();
  if (!key) throw new Error('Run setup first.');
  if (!url) throw new Error('Deploy it as a web app first (step 4).');
  // The part after # never leaves your device, so the key is not sent to any server by opening the link.
  Logger.log('Open this once on each device:\n' + APP_URL + '#connect=' + encodeURIComponent(url) + '|' + key);
}
