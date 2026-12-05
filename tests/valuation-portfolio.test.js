'use strict';
// V4: holdings side by side, with saved assumptions only (app/valuation-portfolio.js). Synthetic company.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../app/valuation-model.js');
const P = require('../app/valuation-portfolio.js');
const company = require('./fixtures/valuation-company.js');

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} != ${b}`);
const KEYS = ['bear', 'base', 'bull'];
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
const item = (set, fin = company(), price = 100) => ({ c: M.compute(fin, set, price), fiscalYear: set.fiscalYear, savedAt: null, stale: false });

test('holdings: lots are added up, targets without shares are kept, nothing else is read', () => {
  const state = { positions: [{ kind: 'stock', ticker: 'A', shares: 3 }, { kind: 'stock', ticker: 'A', shares: 2 }, { kind: 'cash', ticker: 'X', shares: 9 }],
    targets: [{ ticker: 'A', pct: 30 }, { ticker: 'B', pct: 5 }] };
  assert.deepEqual(P.holdings(state), [{ ticker: 'A', shares: 5, targetPct: 30 }, { ticker: 'B', shares: 0, targetPct: 5 }]);
  assert.deepEqual(P.holdings(undefined), []);
});

test('each row is the saved scenario price times the shares, in yen at today\'s rate', () => {
  const set = plan(company()), x = item(set), out = P.compare([{ holding: { ticker: 'A', shares: 10, targetPct: 30 }, item: x }], 150);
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
});

test('the total adds only complete rows; missing analyses and failures are named, never filled in', () => {
  const set = plan(company()), partial = plan(company());
  delete partial.scenarios.bear.forwardPer;
  const out = P.compare([
    { holding: { ticker: 'A', shares: 10, targetPct: 30 }, item: item(set) },
    { holding: { ticker: 'B', shares: 5, targetPct: 20 }, item: item(partial) },
    { holding: { ticker: 'C', shares: 4, targetPct: 10 }, item: { c: null } },
    { holding: { ticker: 'D', shares: 1, targetPct: 5 }, item: { error: '取得失敗' } },
    { holding: { ticker: 'E', shares: 0, targetPct: 5 }, item: item(set) }
  ], 150);
  const by = Object.fromEntries(out.rows.map(r => [r.ticker, r]));
  assert.deepEqual([by.A.status, by.B.status, by.C.status, by.D.status, by.E.status], ['ok', 'partial', 'none', 'error', 'ok']);
  assert.equal(by.B.scenarios.bear.price, null);
  assert.deepEqual(out.total.tickers, ['A']);                       // E holds no shares
  assert.deepEqual(out.total.left.sort(), ['B', 'C', 'D']);
  near(out.total.usd, 1000);
});

test('without a rate the figures stay in dollars; tickers with different years are both listed', () => {
  const a = plan(company()), b = plan(company(), undefined, 1);
  const out = P.compare([{ holding: { ticker: 'A', shares: 1, targetPct: null }, item: item(a) },
    { holding: { ticker: 'B', shares: 1, targetPct: null }, item: item(b) }], null);
  assert.equal(out.fx, null);
  assert.equal(out.total.jpy, null);
  assert.ok(out.total.usd > 0 && out.rows.every(r => r.jpy === null));
  assert.deepEqual(out.total.years, [a.fiscalYear, a.fiscalYear + 1]);
});

test('per year: weighted by today\'s value, and left out when a ticker has none', () => {
  const set = plan(company()), x = item(set), y = item(plan(company(), [10, 15, 20]));
  const both = P.compare([{ holding: { ticker: 'A', shares: 30, targetPct: null }, item: x }, { holding: { ticker: 'B', shares: 10, targetPct: null }, item: y }], 1);
  const w = (x.c.scenarios.base.perYear * 3000 + y.c.scenarios.base.perYear * 1000) / 4000;
  assert.ok(Number.isFinite(w));
  near(both.total.scenarios.base.perYear, w);
  const none = { ...y, c: { ...y.c, scenarios: { ...y.c.scenarios, base: { ...y.c.scenarios.base, perYear: null } } } };
  const out = P.compare([{ holding: { ticker: 'A', shares: 30, targetPct: null }, item: x }, { holding: { ticker: 'B', shares: 10, targetPct: null }, item: none }], 1);
  assert.equal(out.total.scenarios.base.perYear, null);
});

test('no price: the row is not added up', () => {
  const r = P.compare([{ holding: { ticker: 'A', shares: 10, targetPct: null }, item: item(plan(company()), company(), null) }], 150);
  assert.equal(r.rows[0].status, 'partial');
  assert.equal(r.rows[0].reason, '株価を取得できない');
  assert.deepEqual(r.total.tickers, []);
});
