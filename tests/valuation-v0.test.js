'use strict';
// V0 data quality (docs/research/VALUATION_ENGINE_PLAN.md). Fixtures are SEC companyfacts snapshots.
// EXPECTED was cross-checked against the companies' earnings releases (8-K EX-99.1), see
// docs/FINANCIAL_VERIFICATION.md. [period end, revenue $M, net income $M, GAAP diluted EPS]
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const mod = p => import('file://' + join(__dirname, '..', 'functions/src/sec', p));
const fixture = t => JSON.parse(readFileSync(join(__dirname, 'fixtures/sec', t + '.json'), 'utf8'));
const M = v => Math.round(v / 1e5) / 10;
const EXPECTED = {
  NVDA: [['2024-10-27', 35082, 19309, 0.78], ['2025-01-26', 39331, 22091, 0.89], ['2025-04-27', 44062, 18775, 0.76], ['2025-07-27', 46743, 26422, 1.08], ['2025-10-26', 57006, 31910, 1.3], ['2026-01-25', 68127, 42960, 1.76], ['2026-04-26', 81615, 58321, 2.39], ['2026-07-26', 96221, 59688, 2.46]],
  AVGO: [['2024-11-03', 14054, 4324, 0.9], ['2025-02-02', 14916, 5503, 1.14], ['2025-05-04', 15004, 4965, 1.03], ['2025-08-03', 15952, 4140, 0.85], ['2025-11-02', 18015, 8518, 1.74], ['2026-02-01', 19311, 7349, 1.5], ['2026-05-03', 22187, 9310, 1.91], ['2026-08-02', 29591, 13088, 2.68]],
  PLTR: [['2024-12-31', 827.5, 79, 0.03], ['2025-03-31', 883.9, 214, 0.08], ['2025-06-30', 1003.7, 326.7, 0.13], ['2025-09-30', 1181.1, 475.6, 0.18], ['2025-12-31', 1406.8, 608.7, 0.24], ['2026-03-31', 1632.6, 870.5, 0.34], ['2026-06-30', 1935.5, 1061.9, 0.41], ['2026-09-30', 2313.4, 1128, 0.44]],
  APP: [['2024-12-31', 999.5, 599.2, 1.73], ['2025-03-31', 1159, 576.4, 1.67], ['2025-06-30', 1258.8, 819.5, 2.39], ['2025-09-30', 1405, 835.5, 2.45], ['2025-12-31', 1657.9, 1102.3, 3.24], ['2026-03-31', 1842.4, 1205.6, 3.56], ['2026-06-30', 1923.7, 1266.5, 3.76], ['2026-09-30', 2184.8, 1438.9, 4.3]],
  SOFI: [['2024-12-31', 734.1, 332.5, 0.29], ['2025-03-31', 771.8, 71.1, 0.06], ['2025-06-30', 854.9, 97.3, 0.08], ['2025-09-30', 961.6, 139.4, 0.11], ['2025-12-31', 1025.1, 173.5, 0.13], ['2026-03-31', 1100.4, 166.7, 0.12], ['2026-06-30', 1218.7, 156.6, 0.12], ['2026-09-30', 1385.1, 241, 0.18]],
  CRDO: [['2025-02-01', 135, 29.4, 0.16], ['2025-05-03', 170, 36.6, 0.2], ['2025-08-02', 223.1, 63.4, 0.34], ['2025-11-01', 268, 82.6, 0.44], ['2026-01-31', 407, 157.1, 0.82], ['2026-05-02', 437, 169.1, 0.88], ['2026-08-01', 479, 129.4, 0.67], ['2026-10-31', 540.2, 157, 0.8]],
  RKLB: [['2024-12-31', 132.4, -52.3, -0.1], ['2025-03-31', 122.6, -60.6, -0.12], ['2025-06-30', 144.5, -66.4, -0.13], ['2025-09-30', 155.1, -18.3, -0.03], ['2025-12-31', 179.7, -52.9, -0.09], ['2026-03-31', 200.3, -45, -0.07], ['2026-06-30', 234.1, -49.3, -0.08], ['2026-09-30', 267.8, -79.7, -0.12]],
  SPCX: [['2025-03-31', 4067, -528, null], ['2025-06-30', 4071, -1008, -0.34], ['2025-09-30', 5576, -1054, -0.36], ['2026-03-31', 4694, -4276, null], ['2026-06-30', 7814, -541, -0.09], ['2026-09-30', 14575, 4404, 0.35]],
};
const run = async t => (await mod('financials.js')).analyzeFacts(fixture(t));
const at = (out, end) => out.quarters.find(q => q.end === end);

for (const [t, rows] of Object.entries(EXPECTED)) {
  test(`${t}: latest quarters match the company's filings`, async () => {
    const got = (await run(t)).quarters.slice(-8).map(q => [q.end, M(q.revenue), M(q.netIncome), q.epsDiluted]);
    assert.deepEqual(got, rows);
  });
}

test('net income / diluted shares reproduces EPS (no split error, right period)', async () => {
  for (const t of Object.keys(EXPECTED)) for (const q of (await run(t)).quarters.slice(-8)) {
    if (q.epsDiluted === null || !q.dilutedShares) continue;
    assert.ok(Math.abs(q.netIncome / q.dilutedShares - q.epsDiluted) < 0.03, `${t} ${q.end}`);
  }
});

test('Q4 EPS is disclosed or null, never FY - (Q1+Q2+Q3)', async () => {
  const nvda = await run('NVDA'), avgo = await run('AVGO');
  assert.equal(at(nvda, '2024-01-28').epsDiluted, 0.49);   // was -0.25 before V0
  assert.equal(at(nvda, '2024-01-28').epsDilutedSource, 'earnings-release');
  assert.equal(at(avgo, '2023-10-29').epsDiluted, 0.83);   // was -14.42
  const { cik, ...noDisclosure } = fixture('NVDA');
  const out = (await mod('financials.js')).analyzeFacts(noDisclosure);
  assert.equal(at(out, '2026-01-25').epsDiluted, null);
  assert.equal(at(out, '2026-01-25').epsDilutedTtmBasis, 'fiscal-year');
});

test('splits are detected from re-filed share counts and applied once', async () => {
  const splits = (await run('AVGO')).splits;
  assert.deepEqual(splits.map(s => s.ratio), [10]);
  const { stockSplits, adjustForSplits } = await mod('financials.js');
  const s = stockSplits(fixture('AVGO'));
  const facts = adjustForSplits([{ val: 10, filed: '2023-01-01' }, { val: 1, filed: '2025-01-01' }], s, 'perShare');
  assert.deepEqual(facts.map(f => f.val), [1, 1]);
});

// Official split history (Massive reference data, checked 2026-12-05). Splits before 2021 predate these filings.
const OFFICIAL_SPLITS = { NVDA: [['2021-07-20', 4], ['2024-06-10', 10]], AVGO: [['2024-07-15', 10]],
  PLTR: [], APP: [], SOFI: [], CRDO: [], RKLB: [], SPCX: [] };
test('detected splits equal the official history; the new scale starts with the next 10-Q', async () => {
  for (const [t, official] of Object.entries(OFFICIAL_SPLITS)) {
    const got = (await run(t)).splits;
    assert.deepEqual(got.map(s => s.ratio), official.map(([, ratio]) => ratio), t);
    got.forEach((s, i) => {
      const days = (Date.parse(s.from) - Date.parse(official[i][0])) / 864e5;
      assert.ok(days >= 0 && days <= 100, `${t} ${s.from}`);
    });
  }
});

test('APP: discontinued operations are kept apart from continuing net income', async () => {
  const q = at(await run('APP'), '2025-03-31');
  assert.equal(M(q.netIncome), 576.4);
  assert.equal(M(q.netIncomeContinuing), 723.5);
});

test('APP: growth never spans the restated and original bases', async () => {
  const app = await run('APP');
  assert.ok(app.quarters.every(q => q.revenue > 0));       // 2023 Q4 was -488 before V0
  assert.equal(at(app, '2025-03-31').revenueYoYPct, 70.8);  // was 9.5
  assert.equal(at(app, '2024-03-31').revenueYoYPct, null);
});

test('revisions and sources are kept with the value', async () => {
  const q = at(await run('APP'), '2025-03-31');
  assert.ok(q.provenance.from[0].accn && q.provenance.from[0].filed);
  assert.ok(q.provenance.revisions.length > 1);
});

test('a later copy rounded to millions does not replace the exact figure', async () => {
  assert.equal(at(await run('SOFI'), '2025-12-31').revenueDerived, true);
  const { factsForTags } = await mod('financials.js');
  const f = (val, filed) => ({ start: '2025-01-01', end: '2025-12-31', val, filed, accn: filed, form: '10-K' });
  const cf = { facts: { 'us-gaap': { NetIncomeLoss: { units: { USD: [f(3333751000, '2026-02-19'), f(3334000000, '2026-04-10')] } } } } };
  assert.equal(factsForTags(cf, ['NetIncomeLoss'])[0].val, 3333751000);
});

test('SOFI: total net revenue; cost ratio, FCF and Rule of 40 do not apply to a bank', async () => {
  const sofi = await run('SOFI'), l = sofi.latest;
  assert.equal(l.revenueYoYPct, 44);
  for (const k of ['costRatioPct', 'grossMarginPct', 'fcf', 'fcfTtm', 'ruleOf40']) assert.equal(l[k], null, k);
  const b = (await mod('legacy-adapter.js')).legacyBase(fixture('SOFI'));
  assert.equal(b.netInterestReporter, true);
  assert.ok(b.baseTrend.every(q => q.costRatio === null));
  assert.equal((await run('PLTR')).netInterestReporter, false);
});

test('missing is null, not zero (SPCX has no quarterly history before the listing)', async () => {
  const spcx = await run('SPCX');
  assert.equal(at(spcx, '2025-12-31'), undefined);
  assert.equal(at(spcx, '2026-03-31').epsDiluted, null);
  assert.equal(spcx.latest.revenueTtm, null);
});

test('consensus EPS basis: unknown / estimated only, never confirmed by matching numbers', async () => {
  const { estimateBasis } = await mod('estimates.js');
  const ends = ['2026-07-26', '2026-04-26', '2026-01-25', '2025-10-26'], periods = ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31'];
  const gaap = ends.map(end => ({ end, eps: 1 }));
  const hist = vals => periods.map((period, i) => ({ period, epsActual: vals[i] }));
  assert.deepEqual(estimateBasis(hist([1, 1, 1.01, 1]), gaap), { status: 'estimated', basis: 'GAAP', compared: 4, same: 4 });
  assert.equal(estimateBasis(hist([1.2, 1.2, 1.2, 1]), gaap).basis, 'Non-GAAP');
  assert.equal(estimateBasis(hist([1, 1, 1.2, 1.2]), gaap).status, 'unknown');
  assert.equal(estimateBasis(hist([1, 1, null, null]), gaap).status, 'unknown');
  assert.equal(estimateBasis([], gaap).status, 'unknown');
});
