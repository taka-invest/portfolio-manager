'use strict';
// V5: a saved analysis against the next results (app/valuation-review.js). Synthetic company.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../app/valuation-model.js');
const R = require('../app/valuation-review.js');
const company = require('./fixtures/valuation-company.js');

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} != ${b}`);
const KEYS = ['bear', 'base', 'bull'];
/** The fixture as it looked `back` quarters earlier. */
const earlier = back => {
  const fin = company(), quarters = fin.quarters.slice(0, -back);
  return { ...fin, quarters, latest: quarters.at(-1) };
};
const plan = fin => {
  const set = M.applyGrowth(fin, M.defaults(fin), 'B');
  KEYS.forEach((k, i) => Object.assign(set.scenarios[k], { forwardPer: 20 + i * 5, reason: 'test' }));
  return set;
};
const saved = (fin, set) => ({ ...M.snapshot(fin, set, 'test'), createdAt: '2026-08-10T00:00:00.000Z' });
const total = p => Object.values(p).reduce((a, b) => a + b, 0);

test('the parts add up to the change in price, for every kind of revision', () => {
  const old = earlier(1), set = plan(old), snap = saved(old, set), fin = company();
  const edit = M.clone(set);
  edit.scenarios.base.forwardPer = 18;
  for (const y of edit.scenarios.base.years) Object.assign(y, { revenueGrowth: 0.2, simple: { netMargin: 0.25, shareChange: 0.03 } });
  for (const now of [set, edit]) {
    const r = R.review(fin, M.compute(fin, now, 100), snap);
    assert.equal(r.isNew, true);
    for (const k of KEYS) near(total(r.scenarios[k].parts), r.scenarios[k].after - r.scenarios[k].before);
  }
  const p = R.review(fin, M.compute(fin, edit, 100), snap).scenarios.base.parts;
  assert.ok(p.growth < 0 && p.margin < 0 && p.shares < 0 && p.per < 0);
});

test('unchanged assumptions: only the results move the price', () => {
  const old = earlier(1), set = plan(old), fin = company();
  fin.quarters = fin.quarters.map((q, i, l) => (i === l.length - 1 ? { ...q, revenue: q.revenue * 1.1 } : q));
  fin.latest = fin.quarters.at(-1);
  const r = R.review(fin, M.compute(fin, set, 100), saved(old, set)), p = r.scenarios.base.parts;
  assert.ok(p.base > 0);
  for (const k of ['growth', 'margin', 'shares', 'per', 'year']) near(p[k], 0);
  near(r.quarters[0].error, 0.1);                                     // the extrapolated quarter against the reported one
  assert.deepEqual([r.quarters.length, r.quarters[0].source], [1, 'model']);
});

test('moving to another evaluation year is its own part; a different PER definition is not decomposed', () => {
  const fin = company(), set = plan(fin), snap = saved(fin, set), later = M.clone(set);
  later.fiscalYear += 1;
  for (const k of KEYS) later.scenarios[k].years.push({ ...M.clone(later.scenarios[k].years[1]), fiscalYear: later.fiscalYear + 1 });
  const s = R.review(fin, M.compute(fin, later, 100), snap).scenarios.base;
  near(s.parts.year, s.after - s.before);
  near(s.parts.per, 0);
  const other = { ...M.clone(set), perBasis: 'evalTtm' };
  const r = R.review(fin, M.compute(fin, other, 100), snap).scenarios.base;
  assert.deepEqual([r.parts, r.reason], [null, 'PERの定義が違う']);
});

test('after a split the old price is not compared; missing figures are not read as zero', () => {
  const old = earlier(1), set = plan(old), snap = saved(old, set), fin = company();
  fin.quarters = fin.quarters.map(q => ({ ...q, dilutedShares: q.dilutedShares * 10, epsDilutedTtm: q.epsDilutedTtm / 10 }));
  fin.latest = fin.quarters.at(-1);
  const r = R.review(fin, M.compute(fin, set, 100), snap);
  assert.deepEqual([r.sameShares, r.scenarios.base.before, r.scenarios.base.parts], [false, null, null]);
  assert.equal(r.results.find(x => x.name.startsWith('EPS')).before, null);
  const dividend = company();                                         // 10% stock dividend
  dividend.quarters = dividend.quarters.map(q => ({ ...q, dilutedShares: q.dilutedShares * 1.1, epsDilutedTtm: q.epsDilutedTtm / 1.1 }));
  assert.equal(R.review(dividend, M.compute(dividend, set, 100), saved(old, set)).sameShares, false);
  const blank = company();
  blank.quarters = blank.quarters.map(q => ({ ...q, epsDilutedTtm: null }));
  assert.equal(R.review(blank, M.compute(blank, set, 100), snap).sameShares, true);   // falls back to the share count
  snap.base.sharesSource = 'own';
  const unknown = R.review(blank, M.compute(blank, set, 100), snap);
  assert.deepEqual([unknown.sameShares, unknown.scenarios.base.parts], [null, null]);    // cannot be checked: not compared
});

test('annual forecasts are checked once the year is reported; the entry before the results is the default', () => {
  const fin = company(), set = plan(fin), snap = saved(fin, set), c = M.compute(fin, set, 100);
  assert.deepEqual(R.years(fin, c, [snap]), []);
  const forecast = snap.outputs.base.years[0].revenue;
  const done = { ...fin, annual: [...fin.annual, { end: '2026-12-31', revenue: 1 }, { end: '2027-12-31', revenue: forecast * 0.8 }] };
  const rows = R.years(done, c, [snap]);
  assert.deepEqual(rows.map(y => [y.fiscalYear, y.eps]), [[2027, null]]);
  near(rows[0].error, -0.2);
  const eps = basis => {
    const last = { ...fin.quarters.at(-1), end: '2027-12-31', epsDilutedTtm: 7, epsDilutedTtmBasis: basis };
    return R.years({ ...done, quarters: [...fin.quarters, last] }, c, [snap])[0].eps;
  };
  assert.deepEqual([eps('fiscal-year'), eps('sum-of-quarters')], [7, null]);
  const h = ['2026-09-30', '2026-06-30', '2026-03-31'].map(periodEnd => ({ source: { periodEnd } }));
  assert.deepEqual([R.pick(h, '2026-09-30'), R.pick(h, '2026-12-31'), R.pick(h.slice(0, 1), '2026-09-30')], [1, 0, 0]);
});
