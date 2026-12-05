'use strict';
// V6 (research): DCF and reverse DCF (app/valuation-dcf.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const F = require('../app/valuation-dcf.js');

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} != ${b}`);
const BASE = { revenue: 1e9, fcfMargin: 0.2, margin: 0.3, growth: 0.2, years: 10, discount: 0.1, terminal: 0.03, cash: 5e8, debt: 1e8, shares: 1e8 };

test('value by hand: one year, constant margin', () => {
  const p = { ...BASE, years: 1, fcfMargin: 0.2, margin: 0.2, growth: 0.1 };
  const fcf = 1e9 * 1.1 * 0.2, tv = fcf * 1.03 / 0.07;
  const v = F.value(p);
  near(v.enterprise, (fcf + tv) / 1.1, 1e-3);
  near(v.price, ((fcf + tv) / 1.1 + 5e8 - 1e8) / 1e8, 1e-9);
  near(v.terminalShare, tv / (fcf + tv), 1e-12);
});

test('losses in the forecast years: the whole value is beyond them', () => {
  const v = F.value({ ...BASE, fcfMargin: -1, margin: 0.1, years: 5 });
  assert.ok(v.explicitPv < 0 && v.terminalShare > 1);
});

test('the margin moves in a straight line to the target', () => {
  const v = F.value(BASE);
  near(v.rows[0].margin, 0.21);
  near(v.rows[9].margin, 0.3);
});

test('reverse DCF returns the growth that gives today\'s price, for every cell of the table', () => {
  for (const g of [-0.1, 0, 0.15, 0.6]) {
    const price = F.value({ ...BASE, growth: g }).price;
    near(F.implied(BASE, price).growth, g, 1e-7);
  }
  const price = F.value(BASE).price;
  for (const r of F.impliedTable(BASE, price)) {
    for (const c of r.cells) near(F.value({ ...BASE, years: r.years, discount: c.discount, growth: c.growth }).price, price, 1e-4);
  }
  assert.ok(F.impliedTable(BASE, price)[1].cells[0].growth < F.impliedTable(BASE, price)[1].cells[2].growth);   // a higher rate needs more growth
});

test('outside the range searched, and prices that cannot be explained, are named', () => {
  assert.equal(F.implied(BASE, 1e9).above, F.HIGH);
  assert.equal(F.implied({ ...BASE, cash: 1e12 }, 1).below, F.LOW);
  assert.match(F.implied({ ...BASE, margin: 0 }, 100).reason, /0以下/);
  assert.equal(F.implied(BASE, null).reason, '株価がない');
});

test('missing or unusable inputs give a reason, never a number', () => {
  const cases = [[{ revenue: null }, /売上/], [{ shares: 0 }, /株数/], [{ fcfMargin: null }, /FCF/], [{ margin: null }, /マージン/],
    [{ discount: 0.04, terminal: 0.03 }, /2ポイント/], [{ years: 0 }, /予測年数/], [{ years: 2.5 }, /予測年数/], [{ cash: null }, /現金/], [{ growth: null }, /成長率/]];
  for (const [change, why] of cases) {
    const v = F.value({ ...BASE, ...change });
    assert.equal(v.price, null);
    assert.match(v.reason, why);
  }
});

test('start: the figures of the latest quarter and balance sheet, nothing filled in', () => {
  const fin = { quarters: [{ end: '2026-09-30', revenueTtm: 4e9, fcfTtm: 1e9 }],
    balance: { cash: { end: '2026-09-30', val: 2e9 }, longTermDebt: null } };
  const f = F.start(fin, 5e8);
  assert.deepEqual([f.revenue, f.fcf, f.fcfMargin, f.cash, f.debt, f.shares], [4e9, 1e9, 0.25, 2e9, null, 5e8]);
  assert.match(F.value({ ...BASE, ...f }).reason, /借入金/);
  const bank = F.start({ quarters: [{ end: '2026-09-30', revenueTtm: 4e9, fcfTtm: null }], balance: {} }, 5e8);
  assert.equal(bank.fcfMargin, null);
});

test('early losses can make the implied growth ambiguous: then no answer', () => {
  const p = { ...BASE, fcfMargin: -2, margin: 0.05, years: 3, cash: 2e9, debt: 0 };
  assert.ok(F.value({ ...p, growth: 0.3 }).price < F.value({ ...p, growth: -0.5 }).price);     // more growth, less value here
  const r = F.implied(p, F.value({ ...p, growth: 0.3 }).price);
  assert.equal(r.growth, null);
  assert.equal(r.below, undefined);                                                           // not "below -50%"
  assert.match(r.reason, /一つに決まりません/);
});
