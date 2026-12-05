'use strict';
// 理論株価分析の画面：再計算は通信なし、保存と復元、失敗時の表示、売買計画への影響なし。
const { test, expect } = require('@playwright/test');
const D = require('../app/data.js');
const company = require('./fixtures/valuation-company.js');

async function open(page, { response = company(), saved = null, broken = false, consensus = null } = {}) {
  const calls = [];
  await page.clock.setFixedTime(new Date('2026-12-01T12:00:00Z'));
  await page.addInitScript(({ saved, broken, key, state }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(state));
    window.saves = [];
    window.PMCloud = {
      idToken: async () => 'header.payload.sig',
      loadValuation: async () => { if (broken) throw Error('offline'); return saved || { payload: null, revision: 0, history: [] }; },
      saveValuation: async (...args) => { window.saves.push(args); return args[3] + 1; }
    };
  }, { saved, broken, key: D.KEY, state: { ...D.blank(), confirmed: true, cash: { jpy: 1e6, usd: 0, extraJpy: 0, extraIncluded: true } } });
  await page.route('**/*', route => {
    const u = new URL(route.request().url());
    if (u.hostname !== '127.0.0.1') return route.fulfill({ status: 503, json: {} });
    if (u.pathname.startsWith('/api/')) {
      calls.push(u.pathname + u.search);
      if (u.pathname !== '/api/financials') return route.fulfill({ status: 503, json: {} });
      if (u.searchParams.get('view') === 'consensus') return route.fulfill({ json: consensus });
      return response ? route.fulfill({ json: response }) : route.fulfill({ status: 502, json: { error: 'x' } });
    }
    return route.continue();
  });
  await page.goto('/portfolio_manager.html#valuation');
  await page.locator('#pmv-ticker').fill('acme');
  await page.getByRole('button', { name: '分析する' }).click();
  return calls;
}
const fits = page => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
/** The two choices that decide the result: growth, then PER with its reasoning. */
async function assume(page, pers = { bear: '15', base: '25', bull: '30' }) {
  await page.getByLabel('売上成長率の出発点').selectOption('B');
  for (const [key, per] of Object.entries(pers)) {
    const f = page.locator(`.pmv-scenario[data-scenario=${key}]`);
    await f.getByLabel('PER（倍）').fill(per);
    await f.getByLabel(/PERの根拠/).fill('同業の水準');
  }
}
const card = (page, key) => page.locator(`.pmv-card[data-scenario=${key}]`);

test('shows price, three scenarios, upside and required growth; typing recalculates without a request', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const calls = await open(page);
  await expect(page.locator('#pmv-price')).toHaveText('$100.00');
  // Before the owner's choices there is no price, only what today's price requires.
  await expect(card(page, 'base').locator('strong')).toHaveText('—');
  await expect(page.locator('#pmv-summary')).toContainText('①売上成長率');
  await expect(page.locator('#pmv-summary')).toContainText(/この株価に必要な売上成長率は 年平均 [+-]/);
  await expect(page.getByRole('region', { name: 'PERごとの必要な売上成長率' })).toContainText(/[+-][\d.]+%/);
  await page.getByLabel('売上成長率の出発点').selectOption('B');
  await expect(card(page, 'base')).toContainText('PERが未入力');
  await expect(card(page, 'base')).toContainText(/現在株価に必要なPER [\d.]+倍/);
  await expect(card(page, 'base').locator('strong')).toHaveText('—');
  await assume(page);
  for (const key of ['bear', 'base', 'bull']) {
    await expect(card(page, key).locator('strong')).toHaveText(/^\$[\d,.]+$/);
    await expect(card(page, key)).toContainText(/上昇余地 [+-]?[\d.]+%/);
    await expect(card(page, key)).toContainText(/必要な売上成長率 年平均 [+-][\d.]+%/);
  }
  await expect(page.locator('#pmv-summary')).toContainText('Acme <b>Inc</b>');           // escaped
  const before = calls.length, base = page.locator('.pmv-scenario[data-scenario=base]');
  await base.getByLabel(/PERの根拠/).fill('');
  await expect(card(page, 'base')).toContainText('PERの根拠が未入力');
  await base.getByLabel(/PERの根拠/).fill('同業の水準');
  await expect(card(page, 'base')).toContainText('× PER 25.0倍');
  const first = await card(page, 'base').locator('strong').textContent();
  await base.getByLabel('純利益率 %').first().fill('10');                                  // 2027: not the year the PER uses
  await expect(card(page, 'base').locator('strong')).toHaveText(first);
  await base.getByLabel('純利益率 %').last().fill('10');
  await expect(card(page, 'base').locator('strong')).not.toHaveText(first);
  // Moving to the next field must not lose what is typed there.
  await page.getByLabel(/任意の株価/).click();
  await page.keyboard.type('321');
  await expect(page.locator('#pmv-detail')).toContainText('$321.00');
  await expect(base.getByLabel('純利益率 %').last()).toHaveValue('10');
  await page.getByLabel('感応度表：PERの下限').fill('10');
  await page.getByLabel('感応度表：PERの上限').fill('30');
  await expect(page.getByRole('region', { name: '感応度表（EPS×PER）' })).toContainText('現在株価になるPER');
  await expect(page.getByRole('region', { name: '感応度表（EPS×PER）' }).locator('tbody th').first()).toHaveText('10.0倍');
  expect(calls.length).toBe(before);
  expect(await fits(page)).toBe(true);
  expect(errors).toEqual([]);
});

test('detailed mode is chosen explicitly, saved with its history entry and restored', async ({ page }) => {
  await open(page);
  await page.getByLabel('計算モード').selectOption('detailed');
  await expect(card(page, 'base')).toContainText('—');
  await page.getByLabel('売上成長率の出発点').selectOption('B');
  const base = page.locator('.pmv-scenario[data-scenario=base]');
  for (const [label, value] of [[/営業外損益/, '10'], [/実効税率/, '20'], [/普通株主への調整/, '-5'], [/加重平均株数/, '100']])
    for (const f of await base.getByLabel(label).all()) await f.fill(value);
  await base.getByLabel('PER（倍）').fill('30');
  await base.getByLabel(/PERの根拠/).fill('根拠');
  const price = await card(page, 'base').locator('strong').textContent();
  expect(price).toMatch(/^\$/);
  await page.getByRole('button', { name: '保存して履歴に残す' }).click();
  await expect(page.locator('#pmv-save-status')).toHaveText('分析の根拠を入力してください。');
  await page.getByLabel('分析の根拠・メモ').fill('3Q決算');
  await page.getByRole('button', { name: '保存して履歴に残す' }).click();
  await expect(page.locator('#pmv-save-status')).toHaveText('保存しました。');
  await expect(page.locator('#pmv-save')).toContainText('3Q決算');
  const [[ticker, payload, snapshot, revision]] = await page.evaluate(() => window.saves);
  expect([ticker, revision, payload.calculationMode, snapshot.reason]).toEqual(['ACME', 0, 'detailed', '3Q決算']);
  expect(JSON.stringify(snapshot)).not.toMatch(/upside|quote/);

  const again = await page.context().newPage();
  await open(again, { saved: { payload, revision: 1, history: [{ ...snapshot, createdAt: '2026-12-01T00:00:00.000Z' }] } });
  await expect(again.getByLabel('計算モード')).toHaveValue('detailed');
  await expect(card(again, 'base').locator('strong')).toHaveText(price);
  // Editing, then loading the history entry, brings the saved assumptions back.
  await again.getByLabel('計算モード').selectOption('simple');
  again.on('dialog', d => d.accept());
  await again.getByRole('button', { name: '前提を読み込む' }).click();
  await expect(again.locator('#pmv-summary')).toContainText('計算し直しています');
  await expect(card(again, 'base').locator('strong')).toHaveText(price);
});

test('failures are named: no data, no price, and unreadable settings cannot be overwritten', async ({ page }) => {
  await open(page, { response: null });
  await expect(page.locator('#pmv-status')).toContainText('取得失敗');
  await expect(page.locator('#pmv-body')).toBeHidden();
  const second = await page.context().newPage();
  await open(second, { response: company({ quote: null }), broken: true });
  await expect(second.locator('#pmv-price')).toHaveText('取得失敗');
  await expect(second.getByRole('button', { name: '保存して履歴に残す' })).toBeDisabled();
  await second.locator('#pmv-base summary').click();
  await assume(second);
  await second.getByLabel(/現在株価（手入力/).fill('50');
  await expect(second.locator('#pmv-price')).toHaveText('$50.00');
  await expect(card(second, 'base').locator('strong')).toHaveText(/^\$/);
});

test('changing and saving a valuation leaves the portfolio and trade plans untouched', async ({ page }) => {
  await open(page);
  await expect(card(page, 'base')).toBeVisible();
  const look = () => page.evaluate(() => JSON.stringify([window.PMApp.state(), Object.entries(localStorage).sort(),
    ...['today', 'allocation', 'rebalance', 'after'].map(id => document.getElementById(id).textContent)]));
  const before = await look();
  await assume(page);
  await page.locator('.pmv-scenario[data-scenario=base]').getByLabel('売上成長率 %').first().fill('500');
  await page.getByLabel('分析の根拠・メモ').fill('x');
  await page.getByRole('button', { name: '保存して履歴に残す' }).click();
  await expect(page.locator('#pmv-save-status')).toHaveText('保存しました。');
  expect(await look()).toBe(before);
});

test('a company without a full year of filings: the owner types the base year and keeps the focus', async ({ page }) => {
  await open(page, { response: company({ annual: [], keep: 2 }) });
  await expect(page.locator('#pmv-summary')).toContainText('「基準の値」に手入力');
  await page.getByLabel(/基準の会計年度/).click();
  await page.keyboard.type('2026');
  await page.getByLabel(/基準の売上/).click();
  await page.keyboard.type('2000');
  await expect(page.getByLabel(/基準の売上/)).toHaveValue('2000');
  const base = page.locator('.pmv-scenario[data-scenario=base]');
  for (const [label, value] of [['売上成長率 %', '20'], ['純利益率 %', '20'], ['株数の増減 %', '0'], ['PER（倍）', '25']])
    for (const f of await base.getByLabel(label).all()) await f.fill(value);
  await base.getByLabel(/PERの根拠/).fill('根拠');
  await expect(card(page, 'base').locator('strong')).toHaveText('$144.00');
  await expect(page.locator('body')).not.toContainText(/null年度|undefined|NaN/);
});

test('consensus: fetched on request, compared with the scenarios, never saved', async ({ page }) => {
  const part = avg => ({ avg, low: avg * 0.9, high: avg * 1.1, count: 10 });
  const consensus = { provider: 'Provider <i>', retrievedAt: '2026-12-01T00:00:00Z', basis: { basis: null, compared: 4, same: 3 },
    years: [{ date: '2026-12-31', revenue: part(2e9), eps: part(5) }, { date: '2027-12-31', revenue: part(4e9), eps: { ...part(5), ago30: 4 } }] };
  const calls = await open(page, { consensus });
  await assume(page);
  expect(calls.some(c => c.includes('consensus'))).toBe(false);
  const box = page.locator('#pmv-consensus');
  await expect(box).toContainText('市場予想は未取得です');
  const price = await card(page, 'base').locator('strong').textContent();
  await page.getByRole('button', { name: '市場予想を取得' }).click();
  const table = page.getByRole('region', { name: '市場予想との比較' });
  await expect(table).toContainText('2027年度 売上成長率');
  await expect(table).toContainText('Provider <i>');
  await expect(table).toContainText('30日前から +25.0%');
  await expect(box).toContainText('一致したのは3回（判定できません）');
  await expect(table).not.toContainText('現在株価のPER');
  await expect(box).not.toContainText('強気すぎないか');
  await page.locator('#pmv-basis').selectOption('GAAP');
  await expect(table).not.toContainText('現在株価のPER');                          // a choice without a source changes nothing
  await page.locator('#pmv-proof').fill('提供元の説明');
  await page.locator('#pmv-proof').press('Tab');
  await expect(table).toContainText('現在株価のPER 20.0倍');

  await box.getByText('予想を手入力・JSONで追加').click();
  await page.getByLabel('対象の会計年度').fill('2028');
  await page.getByLabel('売上（百万ドル）', { exact: true }).fill('5000');
  await page.getByRole('button', { name: '追加', exact: true }).click();
  await expect(page.locator('#pmv-est-status')).toContainText('出典がありません');
  await expect(page.getByLabel('売上（百万ドル）', { exact: true })).toHaveValue('5000');
  await box.getByLabel('出典', { exact: true }).fill('IR資料');
  await box.getByLabel('取得日').fill('2026-11-30');
  await page.getByRole('button', { name: '追加', exact: true }).click();
  await expect(table).toContainText('2028年度 売上');
  await box.getByLabel('JSON', { exact: true }).fill('{');
  await page.getByRole('button', { name: 'JSONを取り込む' }).click();
  await expect(page.locator('#pmv-est-status')).toContainText('JSONの形式');
  await box.getByLabel('JSON', { exact: true }).fill('[{"ticker":"ACME","fiscalYear":2027,"revenueM":100,"source":"A","retrievedAt":"2026-11-30"}]');
  await page.getByRole('button', { name: 'JSONを取り込む' }).click();
  await expect(box).toContainText('Bearの売上が市場予想の平均を上回っています（2027年度）');

  await expect(card(page, 'base').locator('strong')).toHaveText(price);          // reference only
  await page.getByLabel('分析の根拠・メモ').fill('x');
  await page.getByRole('button', { name: '保存して履歴に残す' }).click();
  await expect(page.locator('#pmv-save-status')).toHaveText('保存しました。');
  expect(JSON.stringify(await page.evaluate(() => window.saves))).not.toMatch(/Provider|IR資料|提供元の説明|consensus|4000000000|5000000000/);
  expect(await fits(page)).toBe(true);
});

test('consensus failure is shown and leaves the analysis usable', async ({ page }) => {
  await open(page, { consensus: { error: '市場予想の取得回数の上限に達しました' } });
  await page.getByRole('button', { name: '市場予想を取得' }).click();
  await expect(page.locator('#pmv-compare')).toContainText('取得失敗：市場予想の取得回数の上限');
  await expect(page.getByRole('button', { name: '市場予想を取得' })).toBeEnabled();
});

test('after new results: the review names what changed and why, and the verdict is kept with the note', async ({ page }) => {
  const M = require('../app/valuation-model.js'), now = company(), quarters = now.quarters.slice(0, -1), old = { ...now, quarters, latest: quarters.at(-1) };
  const payload = M.applyGrowth(old, M.defaults(old), 'B');
  for (const x of Object.values(payload.scenarios)) Object.assign(x, { forwardPer: 25, reason: 'r' });
  const snapshot = { ...M.snapshot(old, payload, '前回'), createdAt: '2026-08-10T00:00:00.000Z' };
  await open(page, { saved: { payload, revision: 1, history: [snapshot] } });
  await expect(page.locator('#pmv-summary')).toContainText('再評価が必要');
  await expect(page.getByRole('region', { name: '決算の変化' })).toContainText('営業利益率');
  await expect(page.getByRole('region', { name: '前回の売上見込みと実績' })).toContainText('2026-09-30');
  const why = page.getByRole('region', { name: '理論株価が変わった理由' }), per = why.locator('tr', { hasText: 'PER' }).locator('td').nth(1);
  await expect(per).toHaveText('$0.00');
  await page.locator('.pmv-scenario[data-scenario=base]').getByLabel('PER（倍）').fill('20');
  await expect(per).toHaveText(/^−\$/);
  expect(await fits(page)).toBe(true);
  await page.getByLabel('分析の根拠・メモ').fill('3Q');
  await page.getByLabel(/投資仮説の評価/).selectOption('要注意');
  await page.getByRole('button', { name: '保存して履歴に残す' }).click();
  await expect(page.locator('#pmv-save')).toContainText('【要注意】3Q');
  await expect(page.locator('#pmv-summary')).not.toContainText('再評価が必要');
});

test('across holdings: saved assumptions only, in yen at today\'s rate, and the portfolio is untouched', async ({ page }) => {
  const M = require('../app/valuation-model.js'), fin = company(), payload = M.applyGrowth(fin, M.defaults(fin), 'B');
  for (const x of Object.values(payload.scenarios)) Object.assign(x, { forwardPer: 25, reason: 'r' });
  const snapshot = { ...M.snapshot(fin, payload, '前回'), createdAt: '2026-11-10T00:00:00.000Z' };
  const lot = (id, ticker, shares) => ({ id, ticker, kind: 'stock', broker: '架空証券', account: '', accountType: 'specific',
    shares, currency: 'JPY', unitCost: 1000, costJpy: shares * 1000, referenceJpy: null, layer: 1, note: '' });
  const calls = [];
  await page.clock.setFixedTime(new Date('2026-12-01T12:00:00Z'));
  await page.addInitScript(({ key, state, saved }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(state));
    window.PMCloud = { idToken: async () => 'header.payload.sig',
      loadValuation: async ticker => (ticker === 'PLTR' ? saved : { payload: null, revision: 0, history: [] }), saveValuation: async () => 1 };
  }, { key: D.KEY, saved: { payload, revision: 1, history: [snapshot] },
    state: { ...D.blank(), confirmed: true, positions: [lot('a', 'PLTR', 10), lot('b', 'PLTR', 5), lot('c', 'NVDA', 4)],
      cash: { jpy: 1e6, usd: 0, extraJpy: 0, extraIncluded: true } } });
  await page.route('**/*', route => {
    const u = new URL(route.request().url());
    if (u.hostname !== '127.0.0.1') return route.fulfill({ status: 503, json: {} });
    if (u.pathname.startsWith('/api/')) {
      calls.push(u.pathname + u.search);
      return u.pathname === '/api/financials' ? route.fulfill({ json: fin }) : route.fulfill({ status: 503, json: {} });
    }
    return route.continue();
  });
  await page.goto('/portfolio_manager.html#valuation');
  const look = () => page.evaluate(() => JSON.stringify([window.PMApp.state(), Object.entries(localStorage).sort()]));
  const before = await look();
  await page.evaluate(() => {
    const m = window.PMApp.market();
    m.fx = { kind: 'manual', rate: 150, at: Date.now() };
    m.quotes.PLTR = { usd: 100 };
    m.quotes.NVDA = { usd: 50 };
  });
  await page.getByText('保有銘柄の横断比較').click();
  await page.getByRole('button', { name: '保存した前提で比較する' }).click();
  const prices = page.getByRole('region', { name: '銘柄ごとの理論株価' });
  await expect(prices.locator('tr', { hasText: 'PLTR' })).toContainText('15');
  await expect(prices.locator('tr', { hasText: 'NVDA' })).toContainText('未分析');
  // Only the ticker with a saved analysis asks for its filings.
  expect(calls.filter(c => c.startsWith('/api/financials')).map(c => new URL(c, 'http://x').searchParams.get('ticker'))).toEqual(['PLTR']);
  const values = page.getByRole('region', { name: '将来評価額' });
  await expect(values.locator('tr', { hasText: '合計' })).toContainText('¥225,000');                 // 15 shares × $100 × 150
  await expect(values.locator('tr', { hasText: '合計' })).toContainText(`${payload.fiscalYear}-12-31時点`);
  const notes = page.locator('#pmv-across-out ul');
  await expect(notes).toContainText('150.00円/ドル');
  await expect(notes).toContainText('合計に含めていない保有銘柄：NVDA');
  await expect(notes).toContainText('条件付きの合計');
  await expect(notes).toContainText('分析カバー率 88.2%');                                    // 1,500 of 1,700 dollars
  expect(await fits(page)).toBe(true);
  expect(await look()).toBe(before);
  await prices.getByRole('button', { name: 'PLTR' }).click();
  await expect(page.locator('#pmv-ticker')).toHaveValue('PLTR');
  await expect(card(page, 'base').locator('strong')).toHaveText(/^\$[\d,.]+$/);
});

test('across holdings without a login: one message, no request', async ({ page }) => {
  const calls = [];
  await page.addInitScript(({ key, state }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(state));
    window.PMCloud = { idToken: async () => null, loadValuation: async () => { throw Error('Googleログインが必要です。'); } };
  }, { key: D.KEY, state: { ...D.blank(), confirmed: true, cash: { jpy: 1e6, usd: 0, extraJpy: 0, extraIncluded: true } } });
  await page.route('**/*', route => {
    const u = new URL(route.request().url());
    if (u.pathname.startsWith('/api/')) calls.push(u.pathname);
    return u.hostname === '127.0.0.1' && !u.pathname.startsWith('/api/') ? route.continue() : route.fulfill({ status: 503, json: {} });
  });
  await page.goto('/portfolio_manager.html#valuation');
  await page.getByText('保有銘柄の横断比較').click();
  await page.getByRole('button', { name: '保存した前提で比較する' }).click();
  await expect(page.locator('#pmv-across-status')).toContainText('ログインが必要です');
  await expect(page.getByRole('button', { name: '保存した前提で比較する' })).toBeEnabled();
  await expect(page.locator('#pmv-across-out')).toBeEmpty();
  expect(calls.filter(c => c === '/api/financials')).toEqual([]);
});

test('DCF and reverse DCF: from the filings, recalculated without a request, never saved', async ({ page }) => {
  const fin = company();
  const last = fin.quarters.at(-1);
  Object.assign(last, { revenueTtm: 4e9, fcfTtm: 8e8, shareBasedCompTtm: 2e8 });
  fin.latest = last;
  fin.balance = { cash: { end: last.end, val: 1e9 }, longTermDebt: { end: '2021-12-31', val: 0, tag: 'LongTermDebtNoncurrent' } };
  const calls = await open(page, { response: fin });
  const dcf = page.locator('#pmv-dcf');
  await dcf.getByText('簡易DCF・Reverse DCF').click();
  const facts = dcf.getByRole('region', { name: 'DCFの出発点' });
  await expect(facts).toContainText('マージン 20.0%');
  await expect(facts).toContainText('売上の 5.0%');
  await expect(facts).toContainText('使わない（2021-12-31の古い値）');
  await expect(dcf).toContainText('借入がなければ「借入金」に0を入力');                 // an old or missing figure is not taken as zero
  await expect(dcf.getByLabel('最終年のFCFマージン（株式報酬を引く前）%')).toHaveValue('20');
  const before = calls.length;
  await dcf.getByLabel(/^借入金（百万ドル/).fill('0');
  const both = dcf.getByRole('region', { name: '今の株価と整合する売上成長率' });
  await expect(both.locator('tr', { hasText: '株式報酬を引く前のFCF' })).toContainText(/年平均 [+-][\d.]+%/);
  await expect(both.locator('tr', { hasText: '株式報酬を引いたFCF（下の表）' })).toContainText(/約[\d.]+倍/);
  const growthOf = async name => Number((await both.locator('tr', { hasText: name }).locator('td').first().textContent()).match(/([+-][\d.]+)%/)[1]);
  expect(await growthOf('株式報酬を引いたFCF')).toBeGreaterThan(await growthOf('株式報酬を引く前のFCF'));   // less cash needs more growth
  await expect(dcf.getByRole('region', { name: '整合する売上成長率（予測年数×割引率）' }).locator('tbody tr')).toHaveCount(3);
  await expect(dcf).toContainText('売上成長率が未入力');                                    // no Base plan yet
  // Choosing the plan after opening the screen: the empty field follows the Base plan.
  await assume(page);
  const growthField = dcf.getByLabel(/DCFの売上成長率/);
  await expect(growthField).toHaveValue('');
  await expect(growthField).toHaveAttribute('placeholder', /^Base換算 [\d.]+$/);
  await expect(dcf).toContainText(/\$[\d,.]+（現在株価との差/);
  await expect(dcf).not.toContainText('売上成長率が未入力');
  // The plan covers a few years only: it is not carried on for ten, it fades to the perpetual growth.
  await expect(dcf).toContainText(/適用した売上成長率：年[\d.]+%（一定成長率に換算、Baseの計画からの機械的な換算値。Baseの年[\d.]+%を\d年続け、その後10年目に永久成長率3\.0%まで直線で近づけた場合と、10年目の売上が等しくなる率です。途中の年の売上・FCFはその経路と異なります）/);
  const [applied, planned] = (await dcf.textContent()).match(/年([\d.]+)%（一定成長率に換算、Baseの計画からの機械的な換算値。Baseの年([\d.]+)%/).slice(1).map(Number);
  expect(applied).toBeLessThan(planned);
  await expect(growthField).toHaveAttribute('placeholder', `Base換算 ${applied.toFixed(1)}`);
  const yearsField = dcf.getByLabel('予測年数', { exact: true });                                           // recalculated when the years change
  await yearsField.fill('5');
  await expect(dcf).toContainText(/その後5年目に永久成長率3\.0%まで直線で近づけた場合と、5年目の売上が等しくなる率です/);
  await yearsField.fill('1');                                                                // the plan covers every year: no fading
  await expect(dcf).toContainText(`適用した売上成長率：年${planned.toFixed(1)}%（Baseの計画の率をそのまま1年）`);
  await yearsField.fill('10');
  await growthField.fill('15');
  await expect(dcf).toContainText(/が10年目より先（永久成長）の分です/);
  await expect(dcf).toContainText(/10年後の売上は今の約4\.0倍です/);
  await expect(dcf).toContainText('適用した売上成長率：年15.0%（手入力）');
  await assume(page, { bear: '14', base: '24', bull: '29' });                                 // a typed rate is kept
  await expect(dcf).toContainText('適用した売上成長率：年15.0%（手入力）');
  await growthField.fill('');                                                                // cleared: follows the plan again
  await expect(dcf).toContainText(/適用した売上成長率：年[\d.]+%（一定成長率に換算/);
  await growthField.fill('15');
  await expect(dcf.getByRole('region', { name: '1株あたり価値（割引率×永久成長率）' })).toContainText('$');
  await dcf.getByRole('combobox', { name: '株式報酬' }).selectOption('keep');
  await expect(both.locator('tr', { hasText: '株式報酬を引く前のFCF（下の表）' })).toBeVisible();
  await dcf.getByLabel('永久成長率 %').fill('9');
  await expect(dcf).toContainText('2ポイント以上');
  expect(calls.length).toBe(before);
  expect(await fits(page)).toBe(true);
  await page.getByLabel('分析の根拠・メモ').fill('x');
  await page.getByRole('button', { name: '保存して履歴に残す' }).click();
  await expect(page.locator('#pmv-save-status')).toHaveText('保存しました。');
  expect(JSON.stringify(await page.evaluate(() => window.saves))).not.toMatch(/discount|debtOwn|sharesOwn/);
});

test('steps guide: marks the next field, moves on as it is filled, jumps to a step, never fills in or saves', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await open(page);
  const guide = page.getByRole('navigation', { name: '分析の手順' }), hint = page.locator('#pmv-step-hint');
  const current = guide.locator('[aria-current=step]');
  await expect(current).toContainText('売上成長率');
  await expect(guide.locator('li').first()).toHaveAttribute('data-done', 'true');
  await expect(hint).toContainText('次の手順 2／5');
  const choose = page.getByLabel('売上成長率の出発点');
  await expect(choose).toHaveClass(/pmv-next/);
  await expect(page.locator('.pmv-next')).toHaveCount(1);
  await expect(choose).toHaveValue('');                                                    // pointed at, not filled in

  await choose.selectOption('B');
  await expect(current).toContainText('PERと根拠');
  const bear = page.locator('.pmv-scenario[data-scenario=bear]');
  await expect(bear.getByLabel('PER（倍）')).toHaveClass(/pmv-next/);
  await expect(bear.getByLabel('PER（倍）')).toHaveValue('');
  await bear.getByLabel('PER（倍）').fill('15');
  await expect(bear.getByLabel(/PERの根拠/)).toHaveClass(/pmv-next/);                       // the reason comes with the PER

  // Jumping to a step goes to its field.
  await page.locator('#pmv-reason').evaluate(el => el.blur());
  await guide.getByRole('button', { name: /保存/ }).click();
  await expect(page.locator('#pmv-reason')).toBeFocused();

  await assume(page);
  await expect(current).toContainText('保存');
  await expect(page.locator('#pmv-reason')).toHaveClass(/pmv-next/);
  await page.locator('#pmv-reason').fill('決算を反映');
  await expect(page.locator('#pmv-store')).toHaveClass(/pmv-next/);
  expect(await page.evaluate(() => window.saves.length)).toBe(0);                          // the guide never saves
  await page.locator('#pmv-store').click();
  await expect(guide.locator('[aria-current=step]')).toHaveCount(0);
  await expect(hint).toContainText('すべての手順が終わりました');
  await expect(page.locator('.pmv-next')).toHaveCount(0);
  expect(await fits(page)).toBe(true);
  expect(errors).toEqual([]);
});

test('steps guide: no animation when reduced motion is asked for', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  const field = page.getByLabel('売上成長率の出発点');
  await expect(field).toHaveClass(/pmv-next/);
  expect(await field.evaluate(el => getComputedStyle(el).animationName)).toBe('none');
});
