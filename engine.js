/* ============================================================
   ARTHA — engine.js  |  Categoriser + Forecast (pure logic, no DOM)
   Loaded before app.js in the browser; also runs in Node for tests.
   ============================================================ */

(function (root) {
  'use strict';

  const CATEGORIES = ['Food', 'Travel', 'Investment', 'Rent', 'Tech', 'Experience', 'Lifestyle', 'Credit Card Spends', 'Family', 'Others'];

  // ── Name normalisation ───────────────────────────────────
  // "ZOMATO LTD*12345" → "zomato ltd"   ·   "Pg to Delhi Airport" → "pg to delhi airport"
  function normName(name) {
    return String(name || '')
      .toLowerCase()
      .replace(/[0-9]+/g, ' ')
      .replace(/[^a-zऀ-ॿ ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function tokens(name) {
    const n = normName(name);
    return n ? n.split(' ') : [];
  }

  // ── Default keywords (whole-word matching) ───────────────
  // Brand names first; generic words after. Multi-word phrases win over single words
  // ("amazon prime" → Tech beats "amazon" → Lifestyle).
  function getDefaultKeywords() {
    return {
      'Food': ['zomato', 'swiggy', 'blinkit', 'zepto', 'instamart', 'dominos', 'mcdonalds', 'kfc', 'starbucks', 'chaayos',
        'lunch', 'dinner', 'breakfast', 'cafe', 'coffee', 'maggi', 'restaurant', 'chai', 'food', 'snack', 'snacks', 'pizza',
        'biryani', 'thali', 'mess', 'canteen', 'juice', 'ice cream', 'groceries', 'grocery', 'dhaba', 'momos', 'burger'],
      'Travel': ['uber', 'ola', 'rapido', 'irctc', 'redbus', 'indigo', 'makemytrip', 'goibibo', 'ixigo',
        'train', 'flight', 'bus', 'metro', 'cab', 'taxi', 'auto', 'petrol', 'fuel', 'parking', 'toll', 'airport', 'station', 'travel'],
      'Investment': ['sip', 'mutual fund', 'zerodha', 'groww', 'kuvera', 'coin', 'nifty', 'stocks', 'shares', 'ppf', 'fd', 'nps',
        'investment', 'mf', 'trading', 'reserve', 'savings'],
      'Rent': ['rent', 'maintenance', 'society', 'electricity', 'water bill', 'gas bill', 'housing', 'pg', 'hostel'],
      'Tech': ['spotify', 'netflix', 'amazon prime', 'hotstar', 'jiohotstar', 'youtube premium', 'jio', 'airtel', 'vi recharge', 'adobe', 'canva',
        'chatgpt', 'icloud', 'google one', 'software', 'recharge', 'internet', 'wifi', 'broadband'],
      'Experience': ['bookmyshow', 'district', 'pvr', 'inox', 'movie', 'concert', 'event', 'game', 'match', 'show', 'theatre',
        'trip', 'tour', 'pickleball', 'bowling', 'timezone'],
      'Lifestyle': ['myntra', 'ajio', 'nykaa', 'amazon', 'flipkart', 'meesho', 'shopping', 'clothes', 'gym', 'salon', 'laundry',
        'haircut', 'spa', 'grooming', 'fashion', 'beauty', 'charity', 'donation'],
      'Credit Card Spends': ['credit card bill', 'cc bill', 'card payment', 'hdfc bill', 'icici bill', 'axis bill', 'sbi card'],
      // Money sent to or spent on family. Food words win ties ("Mummy Blinkit" stays Food).
      'Family': ['mummy', 'mumma', 'mom', 'maa', 'papa', 'dad', 'appu', 'family'],
      'Others': []
    };
  }

  // Find the best whole-word keyword match. Longest phrase wins; ties go to category order.
  function keywordMatch(name, keywords) {
    const t = tokens(name);
    if (!t.length) return null;
    const joined = ' ' + t.join(' ') + ' ';
    let best = null;
    CATEGORIES.forEach((cat, catIdx) => {
      (keywords[cat] || []).forEach(kw => {
        const k = normName(kw);
        if (!k) return;
        if (joined.includes(' ' + k + ' ')) {
          const words = k.split(' ').length;
          if (!best || words > best.words || (words === best.words && k.length > best.len) ||
            (words === best.words && k.length === best.len && catIdx < best.catIdx)) {
            best = { cat, words, len: k.length, catIdx };
          }
        }
      });
    });
    return best ? best.cat : null;
  }

  // "Office to Hotel", "Pg to Delhi Airport" → trips
  // Words that mean money moved to someone, not a journey ("Money to parents", "Sent to Akki")
  const NOT_A_TRIP = ['money', 'sent', 'send', 'paid', 'pay', 'transfer', 'gift', 'return', 'loan', 'refund'];
  function looksLikeRoute(name) {
    const t = tokens(name);
    const i = t.indexOf('to');
    if (t.some(w => NOT_A_TRIP.includes(w))) return false;
    return i > 0 && i < t.length - 1 && t.length <= 6;
  }

  // Older labels in your Sheet that map onto today's categories
  const CAT_ALIASES = { 'misc': 'Others', 'wants': 'Lifestyle', 'college': 'Others', 'cc spends': 'Credit Card Spends' };

  function validCat(c) {
    const v = String(c || '').trim();
    if (CATEGORIES.includes(v)) return v;
    return CAT_ALIASES[v.toLowerCase()] || null;
  }

  /**
   * Decide a category.
   * ctx.rules   — { normName: category } corrections you made in the app (highest priority)
   * ctx.learned — { normName: category } learned from your own labelled Sheet rows
   * ctx.keywords — keyword lists per category
   * sheetCat    — the "Key" column value on this row, if any
   * Returns { category, source } where source ∈ you | sheet | learned | keyword | route | none
   */
  function categorise(name, ctx, sheetCat) {
    ctx = ctx || {};
    const n = normName(name);
    if (!n) return { category: 'Others', source: 'none' };
    if (ctx.rules && validCat(ctx.rules[n])) return { category: ctx.rules[n], source: 'you' };
    const s = validCat(sheetCat);
    if (s) return { category: s, source: 'sheet' };
    if (ctx.learned && validCat(ctx.learned[n])) return { category: ctx.learned[n], source: 'learned' };
    const k = keywordMatch(name, ctx.keywords || getDefaultKeywords());
    if (k) return { category: k, source: 'keyword' };
    if (looksLikeRoute(name)) return { category: 'Travel', source: 'route' };
    return { category: 'Others', source: 'none' };
  }

  // Build name → category from rows you labelled yourself (most frequent label wins).
  function learnFromLabels(rows) {
    const counts = {};
    rows.forEach(r => {
      const c = validCat(r.category);
      const n = normName(r.name);
      if (!c || !n) return;
      counts[n] = counts[n] || {};
      counts[n][c] = (counts[n][c] || 0) + 1;
    });
    const out = {};
    Object.entries(counts).forEach(([n, byCat]) => {
      out[n] = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0][0];
    });
    return out;
  }

  // ── Dates ────────────────────────────────────────────────
  function monthKey(dateStr) {
    const m = /^(\d{4})-(\d{2})/.exec(String(dateStr || ''));
    return m ? `${m[1]}-${m[2]}` : '';
  }
  function shiftMonth(mk, delta) {
    const [y, m] = mk.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }
  function daysIn(mk) {
    const [y, m] = mk.split('-').map(Number);
    return new Date(y, m, 0).getDate();
  }
  function todayParts(today) {
    const d = today ? new Date(today) : new Date();
    return { mk: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, day: d.getDate() };
  }
  function median(a) {
    if (!a.length) return 0;
    const s = a.slice().sort((x, y) => x - y);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }
  const sum = (arr, f) => arr.reduce((s, x) => s + (f ? f(x) : x), 0);

  // ── Recurring detection ──────────────────────────────────
  // A name is a monthly bill if, in the 4 months before `mk`, it shows up in ≥3 of them
  // and usually only once or twice a month (so daily things like "Lunch" are excluded).
  // steady = amount barely moves (rent, Spotify); otherwise it's a regular-but-variable bill
  // (credit card bill) and we expect its median amount.
  const LOOKBACK = 4, MIN_HITS = 3, MAX_PER_MONTH = 2, MAX_SPREAD = 0.25;

  function detectRecurring(txns, mk) {
    const months = Array.from({ length: LOOKBACK }, (_, i) => shiftMonth(mk, -(i + 1)));
    const byName = {};
    txns.forEach(t => {
      const tm = monthKey(t.date);
      if (!months.includes(tm)) return;
      const n = normName(t.name);
      if (!n) return;
      byName[n] = byName[n] || { label: t.name, months: {}, counts: {}, days: [] };
      byName[n].months[tm] = (byName[n].months[tm] || 0) + t.amount;
      byName[n].counts[tm] = (byName[n].counts[tm] || 0) + 1;
      byName[n].days.push(Number(String(t.date).slice(8, 10)) || 1);
    });
    const out = [];
    Object.entries(byName).forEach(([n, v]) => {
      const totals = Object.values(v.months);
      if (totals.length < MIN_HITS) return;
      if (median(Object.values(v.counts)) > MAX_PER_MONTH) return;
      const med = median(totals);
      if (!med) return;
      const spread = (Math.max(...totals) - Math.min(...totals)) / med;
      out.push({ norm: n, name: v.label, expected: Math.round(med), typicalDay: Math.round(median(v.days)), steady: spread <= MAX_SPREAD });
    });
    return out.sort((a, b) => b.expected - a.expected);
  }

  // ── Month projection ─────────────────────────────────────
  // Spending that should NOT be stretched across the month:
  // card bills, investments, and big one-off purchases.
  // Tunable settings, chosen by backtesting on real history (see tests/backtest).
  const DEFAULTS = {
    oneOffMin: 2000,      // a single unplanned payment at or above this is a "surprise", not everyday spend
    surpriseWindow: 6,    // months of history used to size the surprise allowance
    surpriseStat: 'median', // 'median' | 'mean' | 'none'
  };
  const LUMPY_CATS = ['Credit Card Spends', 'Investment'];

  function splitMonth(monthTxns, recurringSet, oneOffMin) {
    let fixed = 0, oneOff = 0, variable = 0;
    monthTxns.forEach(t => {
      const n = normName(t.name);
      if (recurringSet.has(n)) fixed += t.amount;
      else if (LUMPY_CATS.includes(t.category) || t.amount >= oneOffMin) oneOff += t.amount;
      else variable += t.amount;
    });
    return { fixed, oneOff, variable };
  }

  /**
   * Projects a month's total.
   * projected = spent so far + fixed bills not yet paid + (everyday daily pace × days left)
   * Everyday pace blends this month's pace with the last 3 months, trusting this month more as it goes on.
   */
  function projectMonth(txns, mk, today, opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const tp = todayParts(today);
    const monthTxns = txns.filter(t => monthKey(t.date) === mk);
    const actual = sum(monthTxns, t => t.amount);
    const dim = daysIn(mk);
    const isCurrent = mk === tp.mk;
    const isFuture = mk > tp.mk;
    if (!isCurrent && !isFuture) {
      return { mk, actual, projected: actual, complete: true, pending: [], fixedPending: 0, dailyPace: 0, daysLeft: 0, surprises: 0 };
    }

    const recurring = detectRecurring(txns, mk);
    const recurringSet = new Set(recurring.map(r => r.norm));
    const seen = new Set(monthTxns.map(t => normName(t.name)));
    const pending = recurring.filter(r => !seen.has(r.norm));
    const fixedPending = sum(pending, r => r.expected);

    // History: everyday spend per day over the last 3 complete months that have data
    const hist = [];
    for (let i = 1; i <= 3; i++) {
      const hm = shiftMonth(mk, -i);
      const ht = txns.filter(t => monthKey(t.date) === hm);
      if (!ht.length) continue;
      hist.push(splitMonth(ht, recurringSet, o.oneOffMin).variable / daysIn(hm));
    }
    const histDaily = hist.length ? sum(hist) / hist.length : null;

    // Surprise allowance: most months have some big unplanned spend (a trip, a gadget, a family transfer).
    // Expect the usual amount of it over the days left, minus what's already happened this month.
    const surpriseHist = [];
    for (let i = 1; i <= o.surpriseWindow; i++) {
      const hm = shiftMonth(mk, -i);
      const ht = txns.filter(t => monthKey(t.date) === hm);
      if (!ht.length) continue;
      surpriseHist.push(splitMonth(ht, recurringSet, o.oneOffMin).oneOff);
    }
    let typicalSurprise = 0;
    if (surpriseHist.length && o.surpriseStat === 'median') typicalSurprise = median(surpriseHist);
    if (surpriseHist.length && o.surpriseStat === 'mean') typicalSurprise = sum(surpriseHist) / surpriseHist.length;

    const daysPassed = isCurrent ? Math.min(tp.day, dim) : 0;
    const daysLeft = dim - daysPassed;
    const nowSplit = splitMonth(monthTxns, recurringSet, o.oneOffMin);
    const nowDaily = daysPassed ? nowSplit.variable / daysPassed : 0;
    const w = histDaily == null ? 1 : daysPassed / dim;
    const dailyPace = histDaily == null ? nowDaily : (w * nowDaily + (1 - w) * histDaily);

    const surprises = Math.round(Math.max(0, typicalSurprise - nowSplit.oneOff) * (daysLeft / dim));

    const projected = Math.round(actual + fixedPending + dailyPace * daysLeft + surprises);
    return { mk, actual, projected, complete: false, pending, fixedPending, dailyPace: Math.round(dailyPace), daysLeft, surprises };
  }

  /**
   * Year view. Only finished months count toward averages and "lowest month".
   */
  function yearSummary(txns, year, today) {
    const tp = todayParts(today);
    const mKeys = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
    const totals = mKeys.map(mk => sum(txns.filter(t => monthKey(t.date) === mk), t => t.amount));
    const completeIdx = mKeys.map((mk, i) => (mk < tp.mk && totals[i] > 0) ? i : -1).filter(i => i >= 0);
    const completeTotals = completeIdx.map(i => totals[i]);
    const avg = completeTotals.length ? sum(completeTotals) / completeTotals.length : 0;
    const recent = completeTotals.slice(-3);
    const baseline = recent.length ? sum(recent) / recent.length : avg;

    let lowest = null;
    completeIdx.forEach(i => { if (!lowest || totals[i] < lowest.amount) lowest = { idx: i, mk: mKeys[i], amount: totals[i] }; });

    const ytd = sum(totals);
    let projectedAnnual = ytd;
    const forecast = mKeys.map(() => null);
    mKeys.forEach((mk, i) => {
      if (mk === tp.mk) {
        const p = projectMonth(txns, mk, today);
        projectedAnnual += p.projected - p.actual;
        forecast[i] = p.projected;
      } else if (mk > tp.mk) {
        projectedAnnual += baseline;
        forecast[i] = Math.round(baseline);
      }
    });

    return { mKeys, totals, completeCount: completeIdx.length, avg, baseline, lowest, ytd, projectedAnnual: Math.round(projectedAnnual), forecast };
  }

  const api = {
    DEFAULTS, CATEGORIES, normName, getDefaultKeywords, keywordMatch, categorise, learnFromLabels,
    detectRecurring, projectMonth, yearSummary, monthKey, shiftMonth,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ArthaEngine = api;
})(typeof window !== 'undefined' ? window : this);
