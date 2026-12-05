'use strict';
// V2: settings -> results -> history entry (app/valuation-model.js). Synthetic company.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../app/valuation-model.js');
const V = require('../research/valuation.js');
const fixture = require('./fixtures/valuation-company.js');

const B = 1e9;
const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a / b - 1) < tol, `${a} != ${b}`);
/** Own PER for every scenario. */
const withPer = (settings, per) => { for (const x of Object.values(settings.scenarios)) { x.forwardPer = per; x.reason = 'test'; } return settings; };

test('starting values come from filings; what filings do not give stays empty', () => {
  const fin = fixture(), d = M.defaults(fin), y = d.scenarios.base.years[0];
  assert.equal(d.fiscalYear, 2027);
  close(y.revenueGrowth, 0.5, 0.01);                       // latest quarter's growth over the year before
  close(y.simple.netMargin, 0.3, 0.01);
  assert.equal(y.detailed.effectiveTaxRate, null);
  assert.equal(y.detailed.nonOperatingIncome, null);
  assert.equal(d.scenarios.base.forwardPer, null);
  assert.ok(d.scenarios.bear.years[0].revenueGrowth < y.revenueGrowth && y.revenueGrowth < d.scenarios.bull.years[0].revenueGrowth);
  assert.match(M.compute(fin, { ...d, calculationMode: 'detailed' }, 100).scenarios.base.years[0].reason, /不足/);
});

test('required growth, fed forward, gives back today\'s price', () => {
  const fin = fixture(), d = withPer(M.defaults(fin), 25), c = M.compute(fin, d, 100).scenarios.base;
  const next = M.clone(d);
  for (const y of next.scenarios.base.years) y.revenueGrowth = c.required.growth;
  close(M.compute(fin, next, 100).scenarios.base.result.price, 100, 1e-6);
});

test('only the selected mode counts, and settings survive a save unchanged', () => {
  const fin = fixture(), d = withPer(M.defaults(fin), 25);
  d.calculationMode = 'detailed';
  for (const x of Object.values(d.scenarios)) for (const y of x.years) Object.assign(y.detailed,
    { nonOperatingIncome: 1e7, effectiveTaxRate: 0.2, commonShareholderAdjustments: 0, dilutedWeightedAverageShares: 1e8 });
  const want = M.compute(fin, d, 100).scenarios.base.result.price;
  assert.ok(want > 0);
  const other = M.clone(d);
  other.scenarios.base.years[0].simple.netMargin = 0.99;
  assert.equal(M.compute(fin, other, 100).scenarios.base.result.price, want);
  assert.deepEqual(M.snapshot(fin, d, 'x').inputs, d);      // restoring the history restores the calculation
});

test('guidance and own figures are used only for the period they belong to', () => {
  const fin = fixture(), d = M.defaults(fin), before = M.facts(fin, d).base.revenue;
  d.base.guidance = { afterQuarter: '2026-09-30', revenue: 1 * B };
  const used = M.facts(fin, d);
  assert.equal(used.base.quarters.at(-1).source, 'guidance');
  assert.notEqual(used.base.revenue, before);
  d.base.guidance.afterQuarter = '2026-06-30';              // that quarter has been reported since
  assert.equal(M.facts(fin, d).base.revenue, before);
  assert.match(M.facts(fin, d).warnings.join(), /会社予想/);
  Object.assign(d.base, { fiscalYear: 2025, revenue: 9 * B, guidance: null });
  assert.equal(M.facts(fin, d).base.revenue, before);
  d.base.fiscalYear = 2026;
  assert.equal(M.facts(fin, d).base.revenue, 9 * B);
});

test('guidance candidates from a release newer than the SEC data are not offered', () => {
  const fin = fixture({ guidance: { filingDate: '2026-11-03', revenue: [{ mid: 900, period: 'quarter', segment: false }, { mid: 3000, period: 'year' }] } });
  assert.deepEqual(M.facts(fin).guidance.map(g => g.mid), [900]);
  fin.guidance.filingDate = '2027-02-03';
  assert.deepEqual(M.facts(fin).guidance, []);
  assert.match(M.facts(fin).warnings.join(), /新しい決算/);
});

test('a split after the latest filing puts shares and EPS on the basis of today\'s price', () => {
  const plain = M.facts(fixture()), split = M.facts(fixture({ splits: { list: [{ date: '2026-11-20', ratio: 10 }] } }));
  close(split.base.dilutedShares, plain.base.dilutedShares * 10);
  close(split.ttm.eps, plain.ttm.eps / 10);
  assert.match(M.facts(fixture({ splits: { error: 'x' } })).warnings.join(), /株式分割/);
});

test('losses and missing history give a reason instead of a price', () => {
  const loss = fixture({ margin: -0.1 }), c = M.compute(loss, withPer(M.defaults(loss), 25), 100).scenarios.base;
  assert.equal(c.result.price, null);
  assert.match(c.result.reason, /赤字/);
  const young = fixture({ annual: [], keep: 2 }), d = withPer(M.defaults(young), 25);
  assert.equal(M.compute(young, d, 100).scenarios.base.result.price, null);
  Object.assign(d.base, { fiscalYear: 2026, revenue: 2 * B });             // the owner supplies the base year
  for (const y of d.scenarios.base.years) Object.assign(y, { revenueGrowth: 0.2, simple: { netMargin: 0.2, shareChange: 0 } });
  close(M.compute(young, d, 100).scenarios.base.result.price, 2 * B * 1.44 * 0.2 / 1e8 * 25);
});

test('history entry recomputes to the same result and holds nothing derived from the market price', () => {
  const fin = fixture(), d = M.defaults(fin);
  d.scenarios.base.forwardPer = 25;
  d.scenarios.base.reason = 'own view';
  const h = M.snapshot(fin, d, 'first');
  assert.deepEqual([h.engineVersion, h.extractorVersion, h.source.periodEnd], [V.ENGINE_VERSION, '1.0.0', '2026-09-30']);
  assert.ok(h.source.accn.length > 0 && h.base.ttm.revenue > 0 && h.base.dilutedShares > 0);
  // Recomputed from the stored entry alone.
  const years = V.project(h.base, { mode: h.inputs.calculationMode, years: h.inputs.scenarios.base.years });
  assert.equal(years[1].eps, h.outputs.base.eps);
  close(h.outputs.base.theoreticalPrice, years[1].eps * 25);
  // Bear uses the stress-test PER, which starts from the market price.
  assert.deepEqual([h.outputs.bear.perMethod, h.outputs.bear.per, h.outputs.bear.theoreticalPrice], ['compression', null, null]);
  const other = { ...fin, quote: { price: 987.65 } };
  assert.deepEqual(M.snapshot(other, d, 'first'), h);
});
