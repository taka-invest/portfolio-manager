'use strict';
// V4: holdings side by side, with saved assumptions only (app/valuation-portfolio.js). Synthetic company.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../app/valuation-model.js');
const P = require('../app/valuation-portfolio.js');
const company = require('./fixtures/valuation-company.js');

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} != ${b}`);
const KEYS = ['bear', 'base', 'bull'];
const TODAY = Date.parse('2026-12-01T00:00:00Z');
const plan = (fin, pers = [20, 25, 30], later = 0) => {
  const start = M.defaults(fin);
  start.fiscalYear += later;
  const set = M.applyGrowth(fin, start, 'B');
  KEYS.forEach((k, i) => {
    Object.assign(set.scenarios[k], { forwardPer: pers[i], reason: 'test' });
    for (const y of set.scenarios[k].years) { y.simple.netMargin ??= 0.3; y.simple.shareChange ??= 0; }
  });
  return set;
};
const item = (set, { fin = company(), price = 100, stale = false } = {}) => ({ c: M.compute(fin, set, price), fiscalYear: set.fiscalYear,
  evalDate: `${set.fiscalYear}-12-31`, savedAt: null, stale });
const hold = (ticker, shares, marketUsd = shares * 100) => ({ ticker, shares, targetPct: null, marketUsd });

test('holdings: lots are added up, targets without shares are kept, nothing else is read', () => {
  const state = { positions: [{ kind: 'stock', ticker: 'A', shares: 3 }, { kind: 'stock', ticker: 'A', shares: 2 }, { kind: 'cash', ticker: 'X', shares: 9 }],
    targets: [{ ticker: 'A', pct: 30 }, { ticker: 'B', pct: 5 }] };
  assert.deepEqual(P.holdings(state), [{ ticker: 'A', shares: 5, targetPct: 30 }, { ticker: 'B', shares: 0, targetPct: 5 }]);
  assert.deepEqual(P.holdings(undefined), []);
});

test('each row is the saved scenario price times the shares, in yen at today\'s rate', () => {
  const x = item(plan(company())), out = P.compare([{ holding: hold('A', 10), item: x }], 150, TODAY);
  const r = out.rows[0];
  assert.equal(r.status, 'ok');
  for (const k of KEYS) {
    const p = x.c.scenarios[k].result.price;
    near(r.scenarios[k].usd, p * 10);
    near(r.scenarios[k].jpy, p * 10 * 150);
    near(r.scenarios[k].upside, p / 100 - 1);
  }
  near(out.total.jpy, 100 * 10 * 150);
  near(out.total.scenarios.base.upside, x.c.scenarios.base.result.price / 100 - 1);
  assert.equal(out.total.sameDate, true);
  near(out.total.coverage, 1);
});

test('the total adds only complete rows; the rest are named, never filled in, and coverage shows the share', () => {
  const set = plan(company()), partial = plan(company());
  delete partial.scenarios.bear.forwardPer;
  const out = P.compare([
    { holding: hold('A', 10), item: item(set) },
    { holding: hold('B', 5), item: item(partial) },
    { holding: hold('C', 4), item: { c: null } },
    { holding: hold('D', 1), item: { error: '取得失敗' } },
    { holding: { ...hold('E', 0), targetPct: 5 }, item: item(set) }
  ], 150, TODAY);
  const by = Object.fromEntries(out.rows.map(r => [r.ticker, r]));
  assert.deepEqual([by.A.status, by.B.status, by.C.status, by.D.status, by.E.status], ['ok', 'partial', 'none', 'error', 'ok']);
  assert.equal(by.B.scenarios.bear.price, null);
  assert.deepEqual(out.total.tickers, ['A']);                       // E holds no shares
  assert.deepEqual(out.left.sort(), ['B', 'C', 'D']);
  near(out.total.usd, 1000);
  near(out.total.coverage, 1000 / 2000);
  assert.deepEqual(out.rows.map(r => r.ticker), ['A', 'B', 'C', 'D', 'E']);     // by the portfolio's value, analysed or not
  const unknown = P.compare([{ holding: hold('A', 10), item: item(set) }, { holding: hold('C', 4, null), item: { c: null } }], 150, TODAY);
  assert.equal(unknown.total.coverage, null);
});

test('nothing to add up: no total, rather than a total of zero', () => {
  const out = P.compare([{ holding: hold('C', 4), item: { c: null } }], 150, TODAY);
  assert.equal(out.total, null);
  assert.deepEqual(out.left, ['C']);
});

test('different dates: a reference sum only, without upside or rate; without a rate the figures stay in dollars', () => {
  const a = plan(company()), b = plan(company(), undefined, 1);
  const out = P.compare([{ holding: hold('A', 1), item: item(a) }, { holding: hold('B', 1), item: item(b) }], null, TODAY);
  assert.equal(out.fx, null);
  assert.equal(out.total.jpy, null);
  assert.ok(out.total.usd > 0 && out.rows.every(r => r.jpy === null));
  assert.equal(out.total.sameDate, false);
  assert.deepEqual(out.total.dates, [`${a.fiscalYear}-12-31`, `${a.fiscalYear + 1}-12-31`]);
  for (const k of KEYS) assert.deepEqual([out.total.scenarios[k].upside, out.total.scenarios[k].perYear], [null, null]);
});

test('per year comes from the totals over the common date, not from an average of rates', () => {
  const x = item(plan(company())), y = item(plan(company(), [10, 15, 20]));
  const out = P.compare([{ holding: hold('A', 30), item: x }, { holding: hold('B', 10), item: y }], 1, TODAY);
  const years = (Date.parse(`${x.fiscalYear}-12-31`) - TODAY) / 864e5 / 365.25, t = out.total.scenarios.base;
  assert.ok(years >= 1);
  near(t.perYear, (t.usd / out.total.usd) ** (1 / years) - 1);
  near(t.usd, x.c.scenarios.base.result.price * 30 + y.c.scenarios.base.result.price * 10);
  const soon = P.compare([{ holding: hold('A', 30), item: x }], 1, Date.parse(`${x.fiscalYear}-06-30`));
  assert.equal(soon.total.scenarios.base.perYear, null);                       // under a year: not annualised
});

test('analyses that need a review are named with their share of the total', () => {
  const set = plan(company());
  const out = P.compare([{ holding: hold('A', 30), item: item(set, { stale: true }) }, { holding: hold('B', 10), item: item(set) }], 1, TODAY);
  assert.deepEqual(out.total.stale, ['A']);
  near(out.total.staleShare, 0.75);
});

test('an analysis past its date is shown but not added up', () => {
  const x = item(plan(company()));
  const out = P.compare([{ holding: hold('A', 10), item: x }], 1, Date.parse(`${x.fiscalYear + 1}-01-15`));
  assert.equal(out.rows[0].status, 'expired');
  assert.equal(out.total, null);
  assert.deepEqual(out.left, ['A']);
});

test('no price: the row is not added up', () => {
  const r = P.compare([{ holding: hold('A', 10), item: item(plan(company()), { price: null }) }], 150, TODAY);
  assert.equal(r.rows[0].status, 'partial');
  assert.equal(r.rows[0].reason, '株価を取得できない');
  assert.equal(r.total, null);
});
