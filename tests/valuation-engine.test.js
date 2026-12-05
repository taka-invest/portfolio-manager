'use strict';
// Valuation Lab engine (research/valuation.js). The PLTR/APP cases are fixed inputs from the
// owner's analysis of 2026-12-04: they check the arithmetic, not whether the PERs are right.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const V = require('../research/valuation.js');
const B = 1e9;
const close = (got, want, tol = 0.005) => assert.ok(Math.abs(got / want - 1) <= tol, `${got} vs ${want}`);

const CASES = {
  PLTR: { price: 181.77, base: { fiscalYear: 2026, revenue: 8.532 * B },
    years: [[2027, 0.7, 0.45, 2.6 * B], [2028, 0.5, 0.46, 2.66 * B]], op: 0.47,
    want: { rev: 14.5 * B, eps: [2.51, 3.76], evalTtm: [100, 251], evalNextFy: [66.5, 250] } },
  APP: { price: 400.83, base: { fiscalYear: 2026, revenue: 8.331 * B },
    years: [[2027, 0.35, 0.65, 0.325 * B], [2028, 0.3, 0.65, 0.318 * B]], op: 0.78,
    want: { rev: 11.25 * B, eps: [22.49, 29.89], evalTtm: [27, 607], evalNextFy: [20, 598] } }
};
const simple = c => ({ mode: 'simple', years: c.years.map(([fiscalYear, revenueGrowth, netMargin, dilutedWeightedAverageShares]) =>
  ({ fiscalYear, revenueGrowth, simple: { netMargin, dilutedWeightedAverageShares } })) });
const own = (value, basis) => V.ownPer(value, { basis, rationale: 'test' });

for (const [t, c] of Object.entries(CASES)) test(`${t}: the verification case is reproduced within 0.5%`, () => {
  const years = V.project(c.base, simple(c));
  close(years[0].revenue, c.want.rev);
  years.forEach((y, i) => close(y.eps, c.want.eps[i]));
  for (const basis of ['evalTtm', 'evalNextFy']) {
    const [multiple, want] = c.want[basis];
    const r = V.scenarioPrice(years, { evalFiscalYear: 2027, per: own(multiple, basis), price: c.price });
    close(r.price, want);
    close(r.upside, want / c.price - 1, 0.02);
    close(r.equivalentPer[basis], multiple);
  }
});

const pltr = V.project(CASES.PLTR.base, simple(CASES.PLTR));
const detailed = { operatingMargin: 0.47, nonOperatingIncome: 0.3 * B, effectiveTaxRate: 0.21, commonShareholderAdjustments: -0.01 * B,
  dilutedWeightedAverageShares: 2.6 * B };

test('detailed mode: operating income -> pretax -> tax -> common shareholders -> EPS', () => {
  const [y] = V.project(CASES.PLTR.base, { mode: 'detailed', years: [{ fiscalYear: 2027, revenueGrowth: 0.7, detailed }] });
  const op = 8.532 * B * 1.7 * 0.47, net = (op + 0.3 * B) * 0.79 - 0.01 * B;
  close(y.operatingIncome, op, 1e-9);
  close(y.eps, net / (2.6 * B), 1e-9);
  const rates = V.taxSensitivity(CASES.PLTR.base, { mode: 'detailed', years: [{ fiscalYear: 2027, revenueGrowth: 0.7, detailed }] }, [0.05, 0.21]);
  assert.ok(rates[0].years[0].eps > rates[1].years[0].eps);
  const [loss] = V.project(CASES.PLTR.base, { mode: 'detailed', years: [{ fiscalYear: 2027, revenueGrowth: 0, detailed: { ...detailed, operatingMargin: -0.5 } }] });
  assert.equal(loss.tax, 0);
  close(V.impliedBurden(0.47, 0.45), 0.0426, 0.01);
});

test('only the selected mode counts, whatever is left in the other one', () => {
  const junk = { netMargin: 9, dilutedWeightedAverageShares: 1, operatingMargin: 9, nonOperatingIncome: 9e12, effectiveTaxRate: 0, commonShareholderAdjustments: 9e12 };
  for (const [mode, other, inputs] of [['simple', 'detailed', { netMargin: 0.45, dilutedWeightedAverageShares: 2.6 * B }], ['detailed', 'simple', detailed]]) {
    const y = { fiscalYear: 2027, revenueGrowth: 0.7, [mode]: inputs };
    assert.deepEqual(V.project(CASES.PLTR.base, { mode, years: [{ ...y, [other]: junk }] }), V.project(CASES.PLTR.base, { mode, years: [y] }));
    const [missing] = V.project(CASES.PLTR.base, { mode, years: [{ fiscalYear: 2027, revenueGrowth: 0.7, [other]: junk }] });
    assert.equal(missing.eps, null);
  }
  assert.equal(V.project(CASES.PLTR.base, { mode: 'auto', years: simple(CASES.PLTR).years })[0].eps, null);
});

test('zero or negative shares, missing values, NaN and Infinity give null and a reason', () => {
  const run = (base, year) => V.project({ ...CASES.PLTR.base, ...base }, { mode: 'simple', years: [{ fiscalYear: 2027, revenueGrowth: 0.1,
    simple: { netMargin: 0.1, dilutedWeightedAverageShares: 1e9 }, ...year }] })[0];
  assert.ok(run({}, {}).eps > 0);
  for (const bad of [0, -1, NaN, Infinity, null, undefined, '5']) {
    const cases = [run({}, { simple: { netMargin: 0.1, dilutedWeightedAverageShares: bad } }), run({ revenue: bad }, {})];
    if (bad !== 0 && bad !== -1) cases.push(run({}, { revenueGrowth: bad }), run({}, { simple: { netMargin: bad, dilutedWeightedAverageShares: 1e9 } }));
    for (const r of cases) { assert.equal(r.eps, null, String(bad)); assert.ok(r.reason); }
    if (bad !== null) assert.equal(V.scenarioPrice(pltr, { evalFiscalYear: 2027, per: own(bad, 'evalTtm') }).price, null);
    assert.equal(V.requiredFor({ targetPrice: 100, per: 20, baseRevenue: B, plan: { mode: 'simple', shares: bad, simple: { netMargin: 0.1 } } }).growth, null);
  }
  const gap = V.project(CASES.PLTR.base, { mode: 'simple', years: simple(CASES.PLTR).years.slice(1) });
  assert.equal(gap[0].eps, null);
});

test('zero EPS or a loss: no PER and no price, with the reason', () => {
  for (const netMargin of [0, -0.1]) {
    const years = V.project(CASES.PLTR.base, { mode: 'simple', years: [{ fiscalYear: 2027, revenueGrowth: 0.1, simple: { netMargin, dilutedWeightedAverageShares: B } }] });
    const r = V.scenarioPrice(years, { evalFiscalYear: 2027, per: own(30, 'evalTtm'), price: 100 });
    assert.equal(r.price, null);
    assert.match(r.reason, /赤字/);
    assert.equal(V.per(100, years[0].eps, 'nowTtm', 'GAAP').value, null);
  }
  assert.equal(V.epsPerMatrix([-1, 0, 2], [10], 10)[0].map(c => c.price).join(), ',,20');
  assert.equal(V.scenarioPrice(pltr, { evalFiscalYear: 2027, per: own(5, 'evalTtm'), valuationMethod: 'evSales' }).price, null);
});

test('PER definitions: mixed periods or accounting are refused, never converted silently', () => {
  const gaap = V.per(100, 2, 'nowNextFy', 'GAAP'), adjusted = V.per(100, 2, 'nowNextFy', 'Non-GAAP'), ttm = V.per(100, 2, 'nowTtm', 'GAAP');
  assert.deepEqual(V.perMismatch(gaap, gaap), []);
  assert.equal(V.perMismatch(gaap, adjusted).length, 1);
  assert.equal(V.perMismatch(ttm, adjusted).length, 2);
  assert.equal(V.compressedPer(ttm, 0.2).value, null);
  assert.equal(V.compressedPer(adjusted, 0.2).value, null);
  const c = V.compressedPer(gaap, 0.2);
  assert.deepEqual([c.value, c.basis, c.stressTest], [40, 'evalNextFy', true]);
  assert.match(V.scenarioPrice(pltr, { evalFiscalYear: 2027, per: ttm }).reason, /評価時点/);
  assert.match(V.scenarioPrice(pltr, { evalFiscalYear: 2027, per: V.ownPer(50, { accounting: 'Non-GAAP', rationale: 'x' }) }).reason, /会計基準/);
  assert.match(V.scenarioPrice(pltr, { evalFiscalYear: 2028, per: own(50, 'evalNextFy') }).reason, /2029年度/);
  assert.equal(V.ownPer(50).value, null);                          // a reason is required
  const past = V.pastPer([10, 20, 30, -5, null], { sampling: 'quarter-end', current: 20 });
  assert.deepEqual([past.count, past.excluded, past.median, past.mean], [3, 2, 20, 20]);
  assert.ok(V.pastPer([10], {}).reason);
});

test('reverse valuation: feeding the answer forward returns the target price (both modes)', () => {
  for (const [mode, inputs] of [['simple', { netMargin: 0.45, dilutedWeightedAverageShares: 2.6 * B }], ['detailed', detailed]]) {
    const plan = { mode, shares: 2.6 * B, [mode]: inputs };
    for (const row of V.requiredGrowthTable({ price: 181.77, pers: [40, 70, 100], plan, baseRevenue: 8.532 * B })) for (const cell of row.cells) {
      const years = V.project(CASES.PLTR.base, { mode, years: [{ fiscalYear: 2027, revenueGrowth: cell.growth, [mode]: inputs }] });
      close(V.scenarioPrice(years, { evalFiscalYear: 2027, per: own(cell.per, 'evalTtm') }).price, 181.77 * (1 + row.upside), 1e-9);
    }
  }
  const r = V.requiredFor({ targetPrice: 200, per: 50, plan: { mode: 'simple', shares: B, simple: { netMargin: 0.4 } }, baseRevenue: 5 * B, years: 2,
    plannedRevenue: 8 * B, plannedEps: 5 });
  close(r.growth, Math.sqrt(2) - 1, 1e-9);                          // 4B / 40% = 10B, two years from 5B
  assert.deepEqual([r.netMargin, r.requiredPer], [0.5, 40]);
});

// Calendar-year quarters ending 2025-12-31 + `extra` quarters of 2026.
const ENDS = [2023, 2024, 2025, 2026].flatMap(y => ['03-31', '06-30', '09-30', '12-31'].map(d => `${y}-${d}`));
const series = (n, f) => ({ quarters: ENDS.slice(0, n).map((end, i) => ({ end, revenue: f(i), basis: 0 })),
  annual: [2023, 2024, 2025, 2026].filter(y => ENDS.indexOf(`${y}-12-31`) < n).map(y => ({ end: `${y}-12-31` })) });

test('extrapolation: constant QoQ growth crosses the fiscal year boundary without a break', () => {
  const g = 0.05, f = i => 100 * (1 + g) ** i;
  const want = [12, 13, 14, 15].reduce((s, i) => s + f(i), 0);
  for (const n of [12, 13, 14, 15]) {
    const r = V.extrapolate(series(n, f), {}), next = n === 12 ? want : want * (1 + g) ** 4;
    assert.equal(r.fiscalYear, n === 12 ? 2026 : 2027);
    for (const m of 'ABCEG') close(r.models[m].revenue, next, 1e-9);
    assert.ok(r.models.D.reason);
  }
});

test('extrapolation: actual quarters and guidance are used as they are', () => {
  const r = V.extrapolate(series(15, i => 100 + i), { guidance: 500 });
  assert.deepEqual(r.baseQuarters.map(q => [q.revenue, q.source]), [[112, 'actual'], [113, 'actual'], [114, 'actual'], [500, 'guidance']]);
  for (const m of Object.values(r.models)) assert.equal(m.baseRevenue, 839);
  close(r.models.D.quarters[0].revenue, 500 * 500 / 114, 1e-9);
  const q1 = V.extrapolate(series(12, i => 100 + i), { guidance: 500 });  // year just completed: guidance is next year's Q1
  assert.equal(q1.baseRevenue, 108 + 109 + 110 + 111);
  assert.deepEqual([q1.models.C.quarters[0].revenue, q1.models.C.quarters[0].source], [500, 'guidance']);
  assert.ok(V.extrapolate(series(12, i => 100 + i), { guidance: NaN }).reason);
});

test('extrapolation: a seasonal business is flagged, and G removes the seasonal jump that C compounds', () => {
  const f = i => 100 * 1.05 ** i * [0.9, 0.95, 1, 1.3][i % 4];
  const r = V.extrapolate(series(12, f), {});
  const truth = [12, 13, 14, 15].reduce((s, i) => s + f(i), 0);
  close(r.models.G.revenue, truth, 1e-9);
  assert.ok(r.models.C.revenue > truth * 1.5);
  assert.ok(r.models.C.warning);
});

test('extrapolation: never mixes a restated basis; short histories say why', () => {
  const s = series(12, i => 100 + i);
  s.quarters.slice(0, 9).forEach(q => { q.basis = 1; });
  assert.ok(V.extrapolate(s, {}).reason);
  assert.equal(V.extrapolate({ quarters: [], annual: [] }, {}).baseRevenue, undefined);
});

test('real filings: PLTR and APP match the first study (adopting the Q4 guidance midpoint)', async () => {
  const { analyzeFacts } = await import('file://' + join(__dirname, '..', 'functions/src/sec/financials.js'));
  for (const [t, guidance, want] of [['PLTR', 2.651 * B, { A: 91, B: 96, C: 98, D: 77 }], ['APP', 2.38 * B, { A: 52, B: 56, C: 59, D: 42 }]]) {
    const fin = analyzeFacts(JSON.parse(readFileSync(join(__dirname, 'fixtures/sec', t + '.json'), 'utf8')));
    const r = V.extrapolate({ quarters: fin.quarters.map(q => ({ end: q.end, revenue: q.revenue, basis: q.provenance.basis })), annual: fin.annual }, { guidance });
    close(r.baseRevenue, CASES[t].base.revenue, 0.001);
    for (const [m, pct] of Object.entries(want)) assert.ok(Math.abs(r.models[m].growth * 100 - pct) < 1, t + m);
  }
});

test('split after the latest filing: EPS moves to the price basis once, earlier splits are left to the SEC layer', () => {
  const splits = [{ date: '2021-07-20', ratio: 4 }, { date: '2024-06-10', ratio: 10 }];
  assert.equal(V.onCurrentShares(6.12, '2024-05-29', splits, '2024-07-01'), 0.612);
  assert.equal(V.onCurrentShares(0.67, '2024-08-28', splits, '2024-09-01'), 0.67);
  assert.equal(V.onCurrentShares(6.12, '2024-05-29', splits, '2024-06-01'), 6.12);
});
