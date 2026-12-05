'use strict';
// 理論株価分析の画面：再計算は通信なし、保存と復元、失敗時の表示、売買計画への影響なし。
const { test, expect } = require('@playwright/test');
const D = require('../app/data.js');
const company = require('./fixtures/valuation-company.js');

async function open(page, { response = company(), saved = null, broken = false } = {}) {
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
