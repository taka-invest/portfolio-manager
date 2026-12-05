'use strict';
// The steps guide (app/valuation-guide.js): which step is next and which field it points at. Synthetic company.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../app/valuation-model.js');
const G = require('../app/valuation-guide.js');
const company = require('./fixtures/valuation-company.js');

const view = (settings, extra = {}) => {
  const fin = company();
  return { settings, compute: M.compute(fin, settings, 100), need: M.yearsNeeded(M.facts(fin, settings).base.fiscalYear, settings),
    growthChoice: true, dirty: true, saved: 0, canSave: true, memo: '', ...extra };
};
const status = g => g.steps.map(x => (x.done ? 'done' : x.current ? 'next' : '-')).join(' ');

test('before a ticker is analysed: step 1, at the ticker field', () => {
  const g = G.steps(null);
  assert.equal(g.next, 0);
  assert.equal(g.steps[0].target, '#pmv-ticker');
  assert.equal(status(g), 'next - - - -');
  assert.deepEqual(g.steps.slice(1).map(x => x.target), [null, null, null, null]);
});

test('the steps follow what has been filled in, and point at the next empty field', () => {
  const fin = company(), set = M.defaults(fin);
  let g = G.steps(view(set));
  assert.equal(status(g), 'done next - - -');
  assert.equal(g.steps[1].target, '[data-path="growthModel"]');

  const grown = M.applyGrowth(fin, set, 'B');
  g = G.steps(view(grown));
  assert.equal(status(g), 'done done next - -');
  assert.equal(g.steps[2].target, '[data-path="scenarios.bear.forwardPer"]');

  grown.scenarios.bear.forwardPer = 15;
  assert.equal(G.steps(view(grown)).steps[2].target, '[data-path="scenarios.bear.reason"]');      // a PER needs its reason
  for (const k of ['bear', 'base', 'bull']) Object.assign(grown.scenarios[k], { forwardPer: 20, reason: '同業の水準' });
  for (const k of ['bear', 'base', 'bull']) for (const y of grown.scenarios[k].years) { y.simple.netMargin ??= 0.3; y.simple.shareChange ??= 0; }
  g = G.steps(view(grown));
  assert.equal(status(g), 'done done done done next');
  assert.equal(g.steps[4].target, '#pmv-reason');
  assert.equal(G.steps(view(grown, { memo: '決算を反映' })).steps[4].target, '#pmv-store');
  assert.equal(G.steps(view(grown, { dirty: false, saved: 1 })).next, null);                        // all done
});

test('without a starting point to choose, the empty growth field itself is pointed at', () => {
  const g = G.steps(view(M.defaults(company()), { growthChoice: false }));
  assert.match(g.steps[1].target, /^\[data-path="scenarios\.bear\.years\.\d+\.revenueGrowth"\]$/);
});

test('without a login the last step names it and points nowhere; a missing price names its reason', () => {
  const g = G.steps(view(M.defaults(company()), { canSave: false }));
  assert.equal(g.steps[4].target, null);
  assert.match(g.steps[4].hint, /ログイン/);
  assert.match(g.steps[3].hint, /まだ計算できません：/);
});

test('the guide never changes the settings', () => {
  const set = M.defaults(company()), before = JSON.stringify(set);
  G.steps(view(set));
  assert.equal(JSON.stringify(set), before);
});
