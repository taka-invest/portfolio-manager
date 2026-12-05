// Point-in-time check of the mechanical extrapolation models (research/valuation.js).
//   node --env-file=functions/.env scripts/valuation-backtest.mjs [TICKER ...]
// Origin: the day a 10-K was filed, using only facts filed up to that day.
// Horizon: the following fiscal year's revenue. Actual growth = both years as stated in the
// NEXT 10-K (same basis). Error = (1 + predicted growth) / (1 + actual growth) - 1.
import { createRequire } from 'node:module';
import { getJson } from '../functions/src/sec-gateway.js';
import { resolveCik } from '../functions/src/sec/company.js';
import { analyzeFacts, annuals, durationFacts } from '../functions/src/sec/financials.js';

const V = createRequire(import.meta.url)('../research/valuation.js');
const DEFAULT = ['NVDA', 'AVGO', 'PLTR', 'APP', 'SOFI', 'CRDO', 'RKLB',           // the owner's holdings
  'AMD', 'CRM', 'NOW', 'NFLX', 'META', 'TSLA', 'SHOP', 'TTD', 'DDOG', 'CRWD', 'NET', 'SNOW', // growth that mostly lasted
  'ZM', 'PTON', 'ROKU', 'SNAP', 'PINS', 'TDOC', 'ETSY', 'TWLO'];                   // growth that stalled
const KEEP = [0.5, 0.6, 0.7, 0.8, 0.9, 1];
const tickers = process.argv.length > 2 ? process.argv.slice(2) : DEFAULT;

const asOf = (cf, day) => ({ ...cf, facts: { 'us-gaap': Object.fromEntries(Object.entries(cf.facts['us-gaap']).map(([tag, t]) =>
  [tag, { units: Object.fromEntries(Object.entries(t.units).map(([u, l]) => [u, l.filter(f => f.filed <= day)])) }])) } });

const rows = [];
for (const t of tickers) {
  let cf;
  try { cf = await getJson(`https://data.sec.gov/api/xbrl/companyfacts/CIK${(await resolveCik(t)).cik}.json`); }
  catch { console.log(t, '取得できず除外'); continue; }
  if (!cf.facts?.['us-gaap']) { console.log(t, 'US-GAAPの提出がなく除外'); continue; }
  const years = annuals(durationFacts(cf, 'revenue'));
  let n = 0;
  for (let i = 0; i + 1 < years.length; i++) {
    const filedIn = years[i].src.versions.find(v => v.form === '10-K');
    const nextFirst = years[i + 1].src.versions.find(v => v.form === '10-K');
    const comparative = nextFirst && years[i].src.versions.find(v => v.accn === nextFirst.accn);
    if (!filedIn || !comparative || (Date.parse(years[i + 1].end) - Date.parse(years[i].end)) / 864e5 > 380) continue;
    const fin = analyzeFacts(asOf(cf, filedIn.filed));
    const input = { annual: fin.annual, quarters: fin.quarters.map(q => ({ end: q.end, revenue: q.revenue, basis: q.provenance.basis })) };
    const r = V.extrapolate(input);
    if (r.reason || r.fiscalYear !== r.baseFiscalYear + 1 || fin.annual.at(-1).end !== years[i].end) continue;
    const actual = nextFirst.val / comparative.val;
    const err = g => (Number.isFinite(g) ? (1 + g) / actual - 1 : null);
    const e = Object.fromEntries('ABCEG'.split('').map(m => [m, err(r.models[m].growth)]));
    for (const k of KEEP) e['F' + k] = err(r.growth === null ? null : r.growth * k);
    // Two years ahead: both years as stated in the 10-K of the second year.
    const second = years[i + 2], last = second?.src.versions.find(v => v.form === '10-K');
    const first = last && years[i].src.versions.find(v => v.accn === last.accn);
    const twoYears = first && (Date.parse(second.end) - Date.parse(years[i].end)) / 864e5 < 745 ? last.val / first.val : null;
    rows.push({ t, end: years[i].end, growth: r.growth, actual: actual - 1, e, twoYears, g: Object.fromEntries('ABEF'.split('').map(m => [m, r.models[m].growth])) });
    n++;
  }
  console.log(t, n + '年度');
}

const stats = list => {
  const s = list.map(Math.abs).sort((a, b) => a - b), n = s.length, p = v => (v * 100).toFixed(1).padStart(7);
  return `${String(n).padStart(4)}${p(s.reduce((a, b) => a + b, 0) / n)}${p(s[Math.floor(n / 2)])}${p(s[Math.floor(n * 0.9)])}${p(list.reduce((a, b) => a + b, 0) / n)}`;
};
function report(title, list) {
  // The same sample for every model, so that the averages are comparable.
  const common = list.filter(r => Object.values(r.e).every(v => v !== null));
  console.log(`\n${title}（${new Set(common.map(r => r.t)).size}社・${common.length}年度）\nモデル   件数 平均誤差 中央値 90%点 偏り（%、+は過大予測）`);
  if (common.length) for (const m of Object.keys(common[0].e)) console.log(m.padEnd(6), stats(common.map(r => r.e[m])));
}
report('全体', rows);
report('基準年の成長率が30%以上', rows.filter(r => r.growth >= 0.3));
const mine = new Set(DEFAULT.slice(0, 7));
report('保有銘柄のみ', rows.filter(r => mine.has(r.t)));
// How far actual revenue fell from each model: (1 + actual) / (1 + predicted). The starting Bear / Bull
// growth on the screen uses the 10% and 90% points (EXTRAPOLATION in app/valuation-model.js). Each model
// keeps every year it can predict, so the sample can be larger than in the comparison above.
const points = list => {
  const v = list.filter(Number.isFinite).sort((a, b) => a - b);
  return `${String(v.length).padStart(3)}年度 ` + [0.1, 0.5, 0.9].map(p => `${p * 100}%点 ${v[Math.floor((v.length - 1) * p)]?.toFixed(3)}`).join('、');
};
const median = list => { const v = list.filter(Number.isFinite).sort((a, b) => a - b); return v[Math.floor((v.length - 1) / 2)]?.toFixed(3); };
// The second year keeps DECAY of the first year's growth; which share fits is measured here.
const ahead = (g, keep) => (1 + g) * (1 + g * keep);
for (const [title, list] of [['全体', rows], ['モデルの成長率が30%以上', null], ['モデルの成長率が30%未満', null]]) {
  console.log(`\nモデルに対する実績の比（${title}）`);
  for (const m of ['A', 'B', 'E', 'F']) {
    const used = list ?? rows.filter(r => (title.endsWith('以上') ? r.g[m] >= 0.3 : r.g[m] < 0.3));
    console.log(m, '1年先', points(used.map(r => (Number.isFinite(r.g[m]) ? (1 + r.actual) / (1 + r.g[m]) : NaN))), `（${new Set(used.map(r => r.t)).size}社、モデルの成長率の中央値 ${median(used.map(r => r.g[m]))}）`);
    for (const keep of [0.5, 0.7, 0.9]) console.log(`  2年先 ×${keep}`, points(used.map(r => (r.twoYears && Number.isFinite(r.g[m]) ? r.twoYears / ahead(r.g[m], keep) : NaN))));
  }
}
