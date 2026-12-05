// Annual analyst consensus for the valuation screen (Alpha Vantage, free: 25 requests a day, one
// a second, personal non-commercial use). Shown on the screen only: never stored, and never
// filled in when the provider has no figure.
import { getJson } from '../sec-gateway.js';
import { analyzeFacts } from './financials.js';
import { estimateBasis } from './estimates.js';
import { resolveCik } from './company.js';

const BASE = 'https://www.alphavantage.co/query';
const KEEP_MS = 12 * 3600_000;
const cache = new Map();                          // ticker -> { until, value }, successful answers only
// Figures arrive as strings; a missing one is null, "None" or "".
const num = v => (v === null || v === undefined || String(v).trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * @returns {Promise<{ provider, retrievedAt, years, basis } | { error }>}
 * The provider's own messages can contain the API key, so they are never passed on.
 */
export async function annualConsensus(ticker, { fetchJson = getJson, apiKey = process.env.ALPHA_VANTAGE_API_KEY,
  now = () => Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  if (!apiKey) return { error: '市場予想の取得元が設定されていません' };
  const kept = cache.get(ticker);
  if (kept && kept.until > now()) return kept.value;
  const ask = name => fetchJson(`${BASE}?function=${name}&symbol=${encodeURIComponent(ticker)}&apikey=${encodeURIComponent(apiKey)}`);

  let json;
  try { json = await ask('EARNINGS_ESTIMATES'); } catch { return { error: '市場予想を取得できませんでした' }; }
  if (json?.Information || json?.Note) return { error: '市場予想の取得回数の上限に達しました。時間をおいてお試しください（1日25回まで、1回の取得で2回分）' };
  const part = (e, k) => ({ avg: num(e[k + '_average']), low: num(e[k + '_low']), high: num(e[k + '_high']), count: num(e[k + '_analyst_count']) });
  const years = (Array.isArray(json?.estimates) ? json.estimates : [])
    .filter(e => e?.horizon === 'fiscal year' && /^\d{4}-\d{2}-\d{2}$/.test(e.date))
    .map(e => ({ date: e.date, revenue: part(e, 'revenue_estimate'),
      eps: { ...part(e, 'eps_estimate'), ago30: num(e.eps_estimate_average_30_days_ago), ago90: num(e.eps_estimate_average_90_days_ago) } }))
    .filter(y => y.revenue.avg !== null || y.eps.avg !== null)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (!years.length) return { error: 'この銘柄の市場予想はありません' };

  // GAAP or not: the same provider's past EPS against the EPS filed with the SEC.
  let basis = estimateBasis([], []), complete = false;
  try {
    await sleep(1200);
    const past = await ask('EARNINGS');
    if (Array.isArray(past?.quarterlyEarnings)) {
      const { cik } = await resolveCik(ticker, fetchJson);
      const { quarters } = analyzeFacts(await fetchJson(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`));
      basis = estimateBasis(past.quarterlyEarnings.slice(0, 6).map(e => ({ period: e.fiscalDateEnding, epsActual: num(e.reportedEPS) })),
        quarters.map(q => ({ end: q.end, eps: q.epsDiluted })), { days: [-10, 10], need: 4 });
      complete = true;
    }
  } catch { /* the basis stays unknown, so EPS is not compared */ }
  const value = { provider: 'Alpha Vantage', retrievedAt: new Date(now()).toISOString(), years, basis };
  if (complete) cache.set(ticker, { until: now() + KEEP_MS, value });
  return value;
}
export const clearForTest = () => cache.clear();
