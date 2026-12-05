'use strict';
// V3: annual consensus from the provider, typed estimates, and the comparison with own scenarios.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const M = require('../app/valuation-model.js');
const fixture = require('./fixtures/valuation-company.js');
const load = () => import('file://' + join(__dirname, '..', 'functions/src/sec/consensus.js'));
const facts = JSON.parse(readFileSync(join(__dirname, 'fixtures/sec/PLTR.json'), 'utf8'));
beforeEach(async () => (await load()).clearForTest());

// Made-up figures in the provider's format (strings, null for "not available").
const year = (date, revenue, eps) => ({ date, horizon: 'fiscal year', eps_estimate_average: eps, eps_estimate_high: '3', eps_estimate_low: 'None',
  eps_estimate_analyst_count: '12', eps_estimate_average_30_days_ago: '1.0', eps_estimate_average_90_days_ago: null,
  revenue_estimate_average: revenue, revenue_estimate_high: '3000000000', revenue_estimate_low: '1000000000', revenue_estimate_analyst_count: '10' });
const estimates = { symbol: 'PLTR', estimates: [year('2027-12-31', '2000000000', '2.0'), year('2026-12-31', '1800000000', null),
  { date: '2026-12-31', horizon: 'fiscal quarter', revenue_estimate_average: '1' }] };
const GAAP = [['2026-09-30', '0.44'], ['2026-06-30', '0.41'], ['2026-03-31', '0.34'], ['2025-12-31', '0.24']];
const upstream = (over = {}) => {
  const seen = [];
  return { seen, apiKey: 'SECRETKEY', sleep: async () => {}, now: () => Date.parse('2026-12-05T00:00:00Z'), fetchJson: async url => {
    seen.push(url);
    if (url.includes('EARNINGS_ESTIMATES')) return over.estimates ?? estimates;
    if (url.includes('function=EARNINGS')) return { quarterlyEarnings: (over.past ?? GAAP).map(([fiscalDateEnding, reportedEPS]) => ({ fiscalDateEnding, reportedEPS })) };
    if (url.endsWith('company_tickers.json')) return { 0: { cik_str: 1321655, ticker: 'PLTR', title: 'Palantir' } };
    return facts;
  } };
};

test('provider answer: annual rows only, missing figures stay missing, basis from the same provider, one fetch per day', async () => {
  const { annualConsensus } = await load(), up = upstream();
  const out = await annualConsensus('PLTR', up);
  assert.deepEqual(out.years.map(y => [y.date, y.revenue.avg, y.eps.avg]), [['2026-12-31', 1.8e9, null], ['2027-12-31', 2e9, 2]]);
  assert.deepEqual([out.years[1].eps.low, out.years[1].eps.ago90, out.years[1].eps.count], [null, null, 12]);
  assert.deepEqual(out.basis, { status: 'estimated', basis: 'GAAP', compared: 4, same: 4 });
  assert.doesNotMatch(JSON.stringify(out), /SECRETKEY/);
  const n = up.seen.length;
  await annualConsensus('PLTR', up);
  assert.equal(up.seen.length, n);
});

test('a partly matching EPS history leaves the basis unknown', async () => {
  const { annualConsensus } = await load();
  const out = await annualConsensus('PLTR', upstream({ past: [['2026-09-30', '0.32'], ...GAAP.slice(1)] }));
  assert.deepEqual([out.basis.basis, out.basis.same], [null, 3]);
  // Three quarters are not enough, and a quarter the SEC data lacks is not matched to its neighbour.
  (await load()).clearForTest();
  const few = await annualConsensus('PLTR', upstream({ past: [['2026-11-30', '0.44'], ...GAAP.slice(0, 3)] }));
  assert.deepEqual([few.basis.basis, few.basis.compared], [null, 3]);
});

test('limit, no coverage, no key and a failed request are named; the provider message is not passed on', async () => {
  const { annualConsensus } = await load();
  const limit = await annualConsensus('PLTR', upstream({ estimates: { Information: 'We have detected your API key as SECRETKEY' } }));
  assert.match(limit.error, /上限/);
  assert.doesNotMatch(JSON.stringify(limit), /SECRETKEY/);
  assert.match((await annualConsensus('PLTR', upstream({ estimates: {} }))).error, /ありません/);
  assert.match((await annualConsensus('PLTR', { apiKey: '' })).error, /設定/);
  assert.match((await annualConsensus('PLTR', { apiKey: 'x', fetchJson: async () => { throw new Error('url?apikey=x'); } })).error, /^市場予想を取得できませんでした$/);
});

const data = (basis, dates = ['2026-12-31', '2027-12-31']) => ({ provider: 'P', retrievedAt: '2026-12-05T00:00:00Z', basis: { basis },
  years: dates.map((date, i) => ({ date, revenue: { avg: (i + 1) * 2e9 }, eps: { avg: 5 } })) });
const computed = () => {
  const fin = fixture(), set = M.applyGrowth(fin, M.defaults(fin), 'B');
  return { fin, c: M.compute(fin, set, 100) };
};

test('estimates are matched to the company fiscal year; another date is dropped', () => {
  const fin = fixture({ annual: [{ end: '2025-01-26', revenue: 1e9 }, { end: '2026-01-25', revenue: 1.5e9 }] });
  assert.deepEqual(M.providerEstimates(fin, data('GAAP', ['2027-01-31', '2027-06-30', '2028-01-31'])).map(e => e.fiscalYear), [2027, 2028]);
});

test('revenue is always compared; EPS and PER only on the GAAP basis', () => {
  const { fin, c } = computed();
  const rows = basis => M.compareEstimates(c, M.providerEstimates(fin, data(basis)));
  const [now, next] = rows('GAAP'), base = c.scenarios.base.years[0];
  assert.equal(now.scenarios.base.revenueGap, c.base.revenue / 2e9 - 1);
  assert.equal(next.growth, 1);
  assert.equal(next.scenarios.base.revenueGap, base.revenue / 4e9 - 1);
  assert.equal(next.scenarios.base.epsGap, base.eps / 5 - 1);
  assert.equal(next.per, 20);
  for (const basis of ['Non-GAAP', null]) {
    const row = rows(basis)[1];
    assert.deepEqual([row.scenarios.base.epsGap, row.per], [null, null]);
    assert.ok(row.scenarios.base.revenueGap !== null);
  }
  assert.equal(M.compareEstimates(c, M.providerEstimates(fin, data(null), 'GAAP'))[1].per, 20);       // the owner's choice
});

test('typed estimates need a source, a date and the EPS basis; one bad row refuses all', () => {
  const ok = { ticker: 'ACME', fiscalYear: 2028, revenueM: 1000, eps: 1.5, epsBasis: 'GAAP', source: 'IR', retrievedAt: '2026-12-01' };
  const parse = (...over) => M.parseEstimates(over.map(o => ({ ...ok, ...o })), 'ACME', '2026-12-05');
  assert.deepEqual([parse({})[0].revenue.avg, parse({ eps: null, epsBasis: null })[0].eps.avg], [1e9, null]);
  for (const [over, why] of [[{ source: ' ' }, /出典/], [{ retrievedAt: '' }, /取得日/], [{ retrievedAt: '2027-01-01' }, /取得日/], [{ epsBasis: null }, /基準/],
    [{ revenueM: null, eps: null }, /売上かEPS/], [{ revenueM: 0 }, /正の数/], [{ eps: '1.5' }, /数値/], [{ fiscalYear: null }, /会計年度/], [{ ticker: 'APP' }, /銘柄コード/], [{ ticker: undefined }, /銘柄コード/]])
    assert.throws(() => parse({}, over), e => why.test(e.message) && e.message.startsWith('2件目'));
  for (const list of [null, {}, []]) assert.throws(() => M.parseEstimates(list, 'ACME', '2026-12-05'));
});
