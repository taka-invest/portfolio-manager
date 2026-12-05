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

test('start: the latest quarter and the balance sheet of the cash date; older items are not used, nothing filled in', () => {
  const at = (end, val, tag) => ({ end, val, tag });
  const fin = { quarters: [{ end: '2026-09-30', revenueTtm: 4e9, fcfTtm: 1e9, shareBasedCompTtm: 4e8 }],
    sharesOutstanding: { end: '2026-10-30', val: 4.8e8 },
    balance: { cash: at('2026-09-30', 2e9), shortTermInvestments: at('2026-09-30', 1e9), longTermDebt: at('2021-12-31', 0, 'LongTermDebtNoncurrent'),
      longTermDebtCurrent: at('2026-09-30', 3e8), shortTermBorrowings: null } };
  const f = F.start(fin, 5e8);
  assert.deepEqual([f.revenue, f.fcf, f.fcfMargin, f.sbcMargin, f.cash, f.debt], [4e9, 1e9, 0.25, 0.1, 3e9, null]);   // 2021 debt: not used
  assert.deepEqual([f.shares.diluted, f.shares.outstanding], [5e8, 4.8e8]);
  assert.deepEqual(f.debtItems.map(x => x.used), [false, true, false]);
  assert.match(F.value({ ...BASE, cash: f.cash, debt: f.debt }).reason, /借入金/);
  fin.balance.longTermDebt = at('2026-09-30', 2e9, 'LongTermDebtNoncurrent');
  assert.equal(F.start(fin, 5e8).debt, 2.3e9);                                        // long-term + due within a year
  fin.balance.longTermDebt = at('2026-09-30', 2.3e9, 'LongTermDebt');
  assert.equal(F.start(fin, 5e8).debt, 2.3e9);                                        // the total tag already includes it
  const bank = F.start({ quarters: [{ end: '2026-09-30', revenueTtm: 4e9, fcfTtm: null }], balance: {} }, 5e8);
  assert.deepEqual([bank.fcfMargin, bank.cash, bank.sbcMargin], [null, null, null]);
});

test('bounds: growth of −100% or less, and a negative value per share, are not shown as prices', () => {
  assert.match(F.value({ ...BASE, growth: -1 }).reason, /−100%/);
  const v = F.value({ ...BASE, debt: 1e13 });
  assert.equal(v.price, null);
  assert.match(v.reason, /マイナス/);
});

test('early losses can make the implied growth ambiguous: then no answer', () => {
  const p = { ...BASE, fcfMargin: -2, margin: 0.05, years: 3, cash: 2e9, debt: 0 };
  assert.ok(F.value({ ...p, growth: 0.3 }).price < F.value({ ...p, growth: -0.5 }).price);     // more growth, less value here
  const r = F.implied(p, F.value({ ...p, growth: 0.3 }).price);
  assert.equal(r.growth, null);
  assert.equal(r.below, undefined);                                                           // not "below -50%"
  assert.match(r.reason, /安全に逆算できません/);
});

test('the Base plan is not carried on for the whole forecast: it fades to the perpetual growth', () => {
  // Two years at 80%, then 8 years falling in a straight line to 3% in year 10.
  let level = 1.8 ** 2;
  for (let k = 1; k <= 8; k++) level *= 1 + 0.8 + (0.03 - 0.8) * k / 8;
  near(F.fadeGrowth(0.8, 2, 10, 0.03), level ** 0.1 - 1, 1e-12);
  assert.ok(F.fadeGrowth(0.8, 2, 10, 0.03) < 0.5);
  near(F.fadeGrowth(0.2, 3, 3, 0.03), 0.2, 1e-12);                     // the plan covers every year
  near(F.fadeGrowth(0.2, 5, 3, 0.03), 0.2, 1e-12);
  assert.ok(F.fadeGrowth(-0.1, 2, 10, 0.03) > -0.1);                    // below the perpetual growth: it rises to it
  for (const bad of [[null, 2, 10, 0.03], [0.2, 0, 10, 0.03], [0.2, 2, 2.5, 0.03], [0.2, 1.5, 10, 0.03], [-1, 2, 10, 0.03], [0.2, 2, 10, null], [0.2, 2, 10, -1], [1e200, 2, 10, 0.03]]) assert.equal(F.fadeGrowth(...bad), null);
});
