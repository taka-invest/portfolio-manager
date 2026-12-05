// Corrected company financials from SEC EDGAR companyfacts, plus the "マシャ式"
// evaluation. Price is optional and always labelled with its source and time.
import { getJson } from '../sec-gateway.js';
import { finnhubQuote, massiveSplits } from './providers.js';
import { analyzeFacts, EXTRACTOR_VERSION } from './financials.js';
import { latestGuidance } from './guidance.js';
import { evaluate } from './scoring.js';
import { entrySignals, phaseOf } from './screen.js';

export async function resolveCik(ticker, fetchJson = getJson) {
  const map = await fetchJson('https://www.sec.gov/files/company_tickers.json');
  for (const v of Object.values(map)) {
    if (String(v.ticker).toUpperCase() === ticker) return { cik: String(v.cik_str).padStart(10, '0'), name: v.title };
  }
  const err = new Error('ticker not found in SEC company list');
  err.status = 404;
  throw err;
}

/** Latest price from Finnhub /quote (free, personal use; US listings are quoted in USD). */
export async function latestPrice(ticker, fetchJson = getJson) {
  try {
    const q = await finnhubQuote(ticker, { fetchJson });
    return { price: q.price, currency: 'USD', asOf: new Date(q.at).toISOString(), source: 'Finnhub /quote' };
  } catch {
    return null; // price is optional; the model then reports "株価未取得"
  }
}

/**
 * What the valuation screen needs on top: company guidance candidates and splits since the
 * latest filing. Either may fail on its own; the failure is returned, not replaced by a guess.
 */
async function valuationExtras(ticker, cik, latest, deps) {
  const attempt = p => p.catch(() => ({ error: '取得に失敗しました' }));
  const [guidance, splits] = await Promise.all([
    attempt(latestGuidance(cik, deps)),
    latest?.filed ? attempt(massiveSplits(ticker, latest.filed, deps).then(list => ({ list, since: latest.filed }))) : { error: '決算書がありません' }
  ]);
  return { guidance, splits };
}

export async function companyFinancials(ticker, { fetchJson = getJson, fetchText, now = () => new Date(), withPrice = true, valuation = false } = {}) {
  const { cik, name } = await resolveCik(ticker, fetchJson);
  const url = `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`;
  const facts = await fetchJson(url);
  const out = analyzeFacts(facts);
  const quote = withPrice ? await latestPrice(ticker, fetchJson) : null;
  const extras = valuation ? await valuationExtras(ticker, cik, out.latest, { fetchJson, fetchText }) : {};
  return {
    ticker, cik, name: facts.entityName ?? name, extractorVersion: EXTRACTOR_VERSION, ...extras,
    source: { provider: 'SEC EDGAR XBRL companyfacts', url, retrievedAt: now().toISOString(),
      currency: 'USD', note: 'US-GAAP（USD）提出企業のみ。IFRS/20-F・USD以外は対象外' },
    quote,
    quarters: out.quarters.slice(-16),
    signals: (() => {
      const trend = entrySignals(out.quarters.slice(-16));
      return { phase: phaseOf(ticker, trend),
        byQuarter: trend.map(q => ({ end: q.end, score: q.signalScore, flags: q.signals, opMDelta: q.opMDelta, yoyAccel: q.yoyAccel })) };
    })(),
    annualFlows: { buyback: (out.annualFlows.buyback || []).slice(-6), stockIssued: (out.annualFlows.stockIssued || []).slice(-6) },
    annual: out.annual.slice(-6).map(({ accn, filed, ...a }) => a),
    latest: out.latest,
    balance: out.balance,
    ...(valuation ? { sharesOutstanding: out.shares } : {}),
    evaluation: evaluate(out, { ticker, price: quote?.price ?? null }),
    definitions: out.definitions,
    status: 'verification-pending' // 売買判断用の正式機能としてはまだ公開しない
  };
}
