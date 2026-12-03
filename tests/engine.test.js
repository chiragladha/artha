// Engine unit checks (no browser). Run: node tests/engine.test.js
const assert = require('assert');
const E = require('../engine.js');
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok  ' + name); };

t('whole-word matching (no substring traps)', () => {
  assert.equal(E.categorise('PhonePe payment', {}).category, 'Others');
  assert.equal(E.categorise('Money to parents', {}).category, 'Others');
  assert.equal(E.categorise('Business lunch', {}).category, 'Food');
  assert.equal(E.categorise('Amazon Prime', {}).category, 'Tech');
  assert.equal(E.categorise('Amazon', {}).category, 'Lifestyle');
});
t('priority: your rule > sheet label > learned > keyword', () => {
  const ctx = { rules: { lunch: 'Experience' }, learned: { pavit: 'Food' } };
  assert.equal(E.categorise('Lunch', ctx, 'Food').category, 'Experience');
  assert.equal(E.categorise('Dinner', ctx, 'Travel').category, 'Travel');
  assert.equal(E.categorise('Pavit', ctx).category, 'Food');
});
t('Family, with food for family staying Food', () => {
  assert.equal(E.categorise('Mummy', {}).category, 'Family');
  assert.equal(E.categorise('Mummy Blinkit', {}).category, 'Food');
  assert.equal(E.categorise('Misc', {}, 'Misc').category, 'Others');
});
t('trips: "A to B" is Travel', () => {
  assert.equal(E.categorise('Office to Hotel', {}).category, 'Travel');
});
t('forecast: finished month = actual, never stretched', () => {
  const tx = [{ date: '2026-01-01', name: 'Rent', amount: 10000 }, { date: '2026-01-05', name: 'Lunch', amount: 200 }];
  const p = E.projectMonth(tx, '2026-01', '2026-03-10T12:00:00');
  assert.equal(p.complete, true); assert.equal(p.projected, 10200);
});
t('forecast: rent on day 1 does not explode the projection', () => {
  const tx = [];
  for (const mk of ['2025-10', '2025-11', '2025-12', '2026-01']) {
    tx.push({ date: mk + '-01', name: 'Rent', amount: 10000, category: 'Rent' });
    for (let d = 1; d <= 28; d++) tx.push({ date: `${mk}-${String(d).padStart(2, '0')}`, name: 'Lunch', amount: 100, category: 'Food' });
  }
  tx.push({ date: '2026-02-01', name: 'Rent', amount: 10000, category: 'Rent' });
  const p = E.projectMonth(tx, '2026-02', '2026-02-02T12:00:00');
  assert.ok(p.projected > 11000 && p.projected < 15500, 'projected ' + p.projected);
});
t('year summary: lowest month uses finished months only', () => {
  const tx = [{ date: '2026-01-03', name: 'X', amount: 900 }, { date: '2026-02-03', name: 'X', amount: 800 }, { date: '2026-03-01', name: 'X', amount: 10 }];
  const y = E.yearSummary(tx, 2026, '2026-03-02T12:00:00');
  assert.equal(y.lowest.mk, '2026-02');
});
console.log(n + ' engine checks passed');
