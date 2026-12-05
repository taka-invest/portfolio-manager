// Corrected SEC XBRL (companyfacts) financial-statement layer.
// Pure functions: no network, no clock except where passed in. Every value that
// cannot be established from filed data is `null` — never 0.
//
// Fixes relative to the legacy Netlify engine (docs/MIGRATION_AUDIT.md §3):
//  * De-duplicates facts by exact period; the MOST RECENTLY FILED value wins
//    (amendments / restatements such as 10-Q/A, 10-K/A, and later comparatives).
//  * 10-K prior-year comparatives no longer create duplicate annual rows.
//  * Discrete quarters are derived from year-to-date (YTD) cumulative facts, so
//    Q4 (= FY − 9M) and cash-flow quarters (10-Qs report 6M/9M YTD) exist.
//  * YoY and TTM are matched by period END DATE, never by array position.
//  * FCF = operating cash flow − capital expenditure (both required).
//  * EPS uses diluted EPS; definitions are returned with the numbers.
// V0 (docs/research/VALUATION_ENGINE_PLAN.md section 2):
//  * a difference (e.g. Q4 = FY - 9M) is only taken between values on the SAME reporting
//    basis; growth and TTM never span a restatement (null instead).
//  * Q4 EPS is the company's own disclosure or null - never FY EPS - (Q1+Q2+Q3).
//  * per-share values and share counts filed before a stock split are restated once.
import { disclosedQ4 } from './disclosed-q4.js';
'use strict';

const DAY = 86_400_000;
const dayNum = iso => Math.round(Date.parse(iso + 'T00:00:00Z') / DAY);
const isoOf = n => new Date(n * DAY).toISOString().slice(0, 10);
const span = f => dayNum(f.end) - dayNum(f.start) + 1;

// Stored with every valuation snapshot. Raise it when extracted figures can change.
export const EXTRACTOR_VERSION = '1.0.0';
export const QUARTER = [80, 100];
export const ANNUAL = [350, 380];
const within = (d, [a, b]) => d >= a && d <= b;
const finite = v => typeof v === 'number' && Number.isFinite(v);

export const CONCEPTS = {
  // Banks: total net revenue. Their contract-revenue tag is only the fee income.
  revenue: ['RevenuesNetOfInterestExpense', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues',
    'RevenueFromContractWithCustomerIncludingAssessedTax', 'SalesRevenueNet'],
  grossProfit: ['GrossProfit'],
  operatingIncome: ['OperatingIncomeLoss'],
  netIncome: ['NetIncomeLoss'],
  netIncomeContinuing: ['IncomeLossFromContinuingOperations'],
  epsDiluted: ['EarningsPerShareDiluted'],
  epsBasic: ['EarningsPerShareBasic'],
  operatingCashFlow: ['NetCashProvidedByUsedInOperatingActivities'],
  capex: ['PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets'],
  dilutedShares: ['WeightedAverageNumberOfDilutedSharesOutstanding'],
  costOfRevenue: ['CostOfRevenue', 'CostOfGoodsAndServicesSold'],
  buyback: ['PaymentsForRepurchaseOfCommonStock'],
  stockIssued: ['ProceedsFromIssuanceOfCommonStock'],
  // Added back in operating cash flow; the DCF screen can take it out again.
  shareBasedComp: ['ShareBasedCompensation', 'AllocatedShareBasedCompensationExpense']
};
// Point-in-time (balance sheet) concepts.
export const INSTANT_CONCEPTS = {
  cash: ['CashAndCashEquivalentsAtCarryingValue'],
  equity: ['StockholdersEquity'],
  longTermDebt: ['LongTermDebtNoncurrent', 'LongTermDebt'],
  // For the DCF screen: debt due within a year, short-term borrowings and marketable securities.
  longTermDebtCurrent: ['LongTermDebtCurrent'],
  shortTermBorrowings: ['ShortTermBorrowings', 'CommercialPaper'],
  shortTermInvestments: ['ShortTermInvestments', 'MarketableSecuritiesCurrent', 'AvailableForSaleSecuritiesDebtSecuritiesCurrent']
};
const UNITS = { epsDiluted: 'USD/shares', epsBasic: 'USD/shares', dilutedShares: 'shares' };
// Per-share and share-count values cannot be differenced into quarters.
const ADDITIVE = new Set(['revenue', 'grossProfit', 'operatingIncome', 'netIncome', 'netIncomeContinuing', 'operatingCashFlow', 'capex',
  'costOfRevenue', 'buyback', 'stockIssued', 'shareBasedComp']);

/** All duration facts for a metric, merged across fallback tags, one per exact period. */
export function durationFacts(companyfacts, metric) {
  if (metric === 'netIncome') return netIncomeFacts(companyfacts);
  return factsForTags(companyfacts, CONCEPTS[metric], UNITS[metric] ?? 'USD');
}

// When a company files this tag for a period, the other revenue tags are components of it.
const TOTAL_TAGS = new Set(['RevenuesNetOfInterestExpense']);
/** Banks report revenue net of interest expense: cost ratio, FCF and Rule of 40 do not apply. */
export function isNetInterestReporter(companyfacts) {
  return TOTAL_TAGS.has(factsForTags(companyfacts, CONCEPTS.revenue).at(-1)?.tag);
}
const keyOf = f => f.start + '|' + f.end;

/**
 * One fact per exact period (latest filing wins) for an explicit tag list. Every filed
 * version is kept in `versions` (oldest first) so that callers can compare like with like.
 */
export function factsForTags(companyfacts, tags, unit = 'USD') {
  const gaap = companyfacts?.facts?.['us-gaap'] ?? {};
  const periods = new Map(); // "start|end" -> Map(accn -> version)
  tags.forEach((tag, priority) => {
    for (const f of gaap[tag]?.units?.[unit] ?? []) {
      if (!f.start || !f.end || !finite(f.val)) continue;
      const key = keyOf(f), id = f.accn ?? f.filed;
      if (!periods.has(key)) periods.set(key, new Map());
      const byFiling = periods.get(key), old = byFiling.get(id);
      if (old && old.priority <= priority && !(old.tag === tag && f.filed > old.filed)) continue;
      byFiling.set(id, { start: f.start, end: f.end, val: f.val, form: f.form, filed: f.filed,
        accn: f.accn, fy: f.fy, fp: f.fp, tag, priority });
    }
  });
  const out = [];
  for (const byFiling of periods.values()) {
    let versions = [...byFiling.values()];
    if (versions.some(v => TOTAL_TAGS.has(v.tag))) versions = versions.filter(v => TOTAL_TAGS.has(v.tag));
    versions.sort((a, b) => a.filed.localeCompare(b.filed) || b.priority - a.priority);
    // A later filing may repeat the same figure rounded to millions (APP FY2025): keep the exact one.
    if (unit === 'USD') for (let i = 1; i < versions.length; i++) {
      const prev = versions[i - 1].val, v = versions[i].val;
      if (v !== prev && v % 1e6 === 0 && Math.round(prev / 1e6) * 1e6 === v) versions[i] = { ...versions[i], val: prev, filedVal: v };
    }
    const latest = versions.at(-1);
    out.push({ ...latest, days: span(latest), versions });
  }
  return out.sort((a, b) => a.end.localeCompare(b.end) || a.start.localeCompare(b.start));
}

/**
 * Net income attributable to the parent. ProfitLoss includes noncontrolling interests, so
 * it only fills periods without NetIncomeLoss AND without a noncontrolling share (AVGO).
 */
export function netIncomeFacts(companyfacts) {
  const own = factsForTags(companyfacts, CONCEPTS.netIncome);
  const have = new Set(own.map(keyOf));
  const nci = new Set(factsForTags(companyfacts, ['NetIncomeLossAttributableToNoncontrollingInterest'])
    .filter(f => f.val !== 0).map(keyOf));
  const fill = factsForTags(companyfacts, ['ProfitLoss']).filter(f => !have.has(keyOf(f)) && !nci.has(keyOf(f)));
  return [...own, ...fill].sort((a, b) => a.end.localeCompare(b.end) || a.start.localeCompare(b.start));
}

const SPLIT_RATIOS = [1.5, 2, 3, 4, 5, 6, 7, 8, 10, 15, 20, 25, 30, 40, 50];
/**
 * Stock splits, inferred from the filings themselves: the same period's diluted share
 * count is re-filed at a multiple. `from` is the first filing on the new scale, so a value
 * is adjusted exactly when it was filed before that date (no double adjustment).
 * At least two periods must agree.
 */
export function stockSplits(companyfacts) {
  const hits = [];
  for (const f of factsForTags(companyfacts, CONCEPTS.dilutedShares, 'shares')) {
    for (let i = 1; i < f.versions.length; i++) {
      const a = f.versions[i - 1], b = f.versions[i];
      if (!(a.val > 0) || !(b.val > 0)) continue;
      const raw = b.val / a.val, up = raw >= 1 ? raw : 1 / raw;
      const ratio = SPLIT_RATIOS.find(x => Math.abs(up / x - 1) <= 0.02);
      if (ratio) hits.push({ ratio: raw >= 1 ? ratio : 1 / ratio, after: a.filed, from: b.filed });
    }
  }
  const splits = [];
  for (const h of hits.sort((a, b) => a.from.localeCompare(b.from))) {
    const s = splits.find(x => x.ratio === h.ratio && h.after < x.from);
    if (s) s.periods++;
    else splits.push({ ratio: h.ratio, from: h.from, periods: 1 });
  }
  return splits.filter(s => s.periods >= 2);
}

/** Share counts ('shares') or per-share values ('perShare') on today's share basis. */
export function adjustForSplits(facts, splits, kind) {
  if (!splits.length) return facts;
  const factor = filed => splits.reduce((m, s) => (filed < s.from ? m * s.ratio : m), 1);
  const fix = v => {
    const k = factor(v.filed);
    return k === 1 ? v : { ...v, val: kind === 'shares' ? v.val * k : v.val / k, splitFactor: k };
  };
  return facts.map(f => ({ ...fix(f), ...(f.versions ? { versions: f.versions.map(fix) } : {}) }));
}

/** Period ends whose filed values differ between filings by > tolerance (restatements). */
export function restatedPeriods(companyfacts, metric, tolerance = 0.005) {
  const out = new Set();
  for (const f of durationFacts(companyfacts, metric)) {
    const vals = f.versions.map(v => v.val), min = Math.min(...vals), max = Math.max(...vals);
    if (max > 0 && (max - min) / max > tolerance) out.add(f.end);
  }
  return out;
}

/** Latest point-in-time value (balance sheet), most recently filed for the latest date. */
export function latestInstant(companyfacts, metric) {
  const gaap = companyfacts?.facts?.['us-gaap'] ?? {};
  let best = null;
  INSTANT_CONCEPTS[metric].forEach((tag, priority) => {
    for (const f of gaap[tag]?.units?.USD ?? []) {
      if (f.start || !f.end || !finite(f.val)) continue;
      const better = !best || f.end > best.end || (f.end === best.end && (f.filed > best.filed ||
        (f.filed === best.filed && priority < best.priority)));
      if (better) best = { end: f.end, val: f.val, filed: f.filed, form: f.form, tag, priority };
    }
  });
  return best;
}

/** Shares outstanding from the cover page (dei), summed across share classes on the latest date. */
export function sharesOutstanding(companyfacts) {
  const list = companyfacts?.facts?.dei?.EntityCommonStockSharesOutstanding?.units?.shares ?? [];
  if (!list.length) return null;
  const latest = list.reduce((m, f) => (f.end > m ? f.end : m), '');
  const onDate = list.filter(f => f.end === latest && finite(f.val));
  // One value per filing per class; take the most recent filing on that date.
  const filed = onDate.reduce((m, f) => (f.filed > m ? f.filed : m), '');
  const vals = onDate.filter(f => f.filed === filed);
  return { end: latest, val: vals.reduce((s, f) => s + f.val, 0), classes: vals.length };
}

const near = (a, b, scale, tol = 0.001) => Math.abs(a - b) <= Math.abs(scale) * tol;

/**
 * long - short for two cumulative facts with the same start, from versions on the same
 * basis: no different value of `long` was filed between `short` and the version used.
 */
function ytdDifference(long, short) {
  for (const l of [...long.versions].reverse()) {
    const s = short.versions.filter(v => v.filed <= l.filed).at(-1);
    if (!s || TOTAL_TAGS.has(s.tag) !== TOTAL_TAGS.has(l.tag)) continue;
    const next = long.versions.find(v => v.filed >= s.filed);
    if (near(next.val, l.val, l.val)) return { val: l.val - s.val, l, s };
  }
  return null;
}

/** Quarters implied by two facts inside ONE filing (6M - Q2 = restated Q1, 9M - 6M = Q3 ...). */
function sameFilingQuarters(facts) {
  const filings = new Map();
  for (const f of facts) {
    if (f.days > ANNUAL[1]) continue;
    for (const v of f.versions) {
      const id = v.accn ?? v.filed;
      if (!filings.has(id)) filings.set(id, []);
      filings.get(id).push({ ...v, days: f.days });
    }
  }
  const best = new Map(); // end -> newest candidate
  for (const list of filings.values()) {
    for (const a of list) for (const b of list) {
      if (a.days <= b.days || !within(a.days - b.days, QUARTER) || TOTAL_TAGS.has(a.tag) !== TOTAL_TAGS.has(b.tag)) continue;
      let p = null;
      if (a.start === b.start) p = { start: isoOf(dayNum(b.end) + 1), end: a.end };
      else if (a.end === b.end) p = { start: a.start, end: isoOf(dayNum(b.start) - 1) };
      if (!p) continue;
      const old = best.get(p.end);
      if (!old || a.filed > old.filed) best.set(p.end, { ...p, val: a.val - b.val, filed: a.filed, scale: a.val, minuend: a, subtrahend: b });
    }
  }
  return best;
}

/**
 * Discrete fiscal quarters: filed ~3-month facts, plus (additive metrics only) differences
 * of cumulative facts on the same basis. `basis` groups quarters that may be compared.
 */
export function quarters(facts, { additive = true } = {}) {
  facts = facts.map(f => f.versions ? f : { ...f, versions: [f] });
  const out = new Map(); // end -> quarter
  for (const f of facts) {
    if (within(f.days, QUARTER)) out.set(f.end, { start: f.start, end: f.end, val: f.val, derived: false, direct: true, src: f });
  }
  if (additive) {
    for (const c of sameFilingQuarters(facts).values()) {
      const direct = out.get(c.end);
      // Keep the filed value unless a later filing restated the period.
      if (direct && (c.filed <= direct.src.filed || near(c.val, direct.val, c.scale))) continue;
      out.set(c.end, { start: c.start, end: c.end, val: c.val, derived: true, direct: false, method: 'same-filing',
        src: { minuend: c.minuend, subtrahend: c.subtrahend } });
    }
    for (const long of facts) {
      if (long.days > ANNUAL[1] || out.has(long.end)) continue;
      for (const short of facts) {
        if (short.start !== long.start || !within(long.days - short.days, QUARTER)) continue;
        const d = ytdDifference(long, short);
        if (d) out.set(long.end, { start: isoOf(dayNum(short.end) + 1), end: long.end, val: d.val, derived: true, direct: false,
          method: 'ytd', src: { minuend: d.l, subtrahend: d.s } });
      }
    }
    // Fallback when no 9M YTD fact exists: Q4 = FY - (Q1+Q2+Q3) for three contiguous quarters.
    for (const fy of facts.filter(f => within(f.days, ANNUAL))) {
      if (out.has(fy.end)) continue;
      const inside = [...out.values()].filter(q => q.start >= fy.start && q.end < fy.end)
        .sort((a, b) => a.end.localeCompare(b.end));
      if (inside.length !== 3 || inside[0].start !== fy.start) continue;
      const contiguous = inside.every((q, k) => k === 0 || dayNum(q.start) - dayNum(inside[k - 1].end) === 1);
      const qDays = dayNum(fy.end) - dayNum(inside[2].end);
      if (!contiguous || !within(qDays, QUARTER)) continue;
      // Same basis only: the full year must not have been restated since the quarters were first filed.
      const first = inside.map(q => (q.src.versions?.[0] ?? q.src.minuend).filed).sort()[0];
      if (!fy.versions.filter(v => v.filed >= first).every(v => near(v.val, fy.val, fy.val))) continue;
      out.set(fy.end, { start: isoOf(dayNum(inside[2].end) + 1), end: fy.end, val: fy.val - inside.reduce((s, q) => s + q.val, 0),
        derived: true, direct: false, method: 'annual', src: { annual: fy, quarters: inside.map(q => q.end) } });
    }
  }
  // Collapse the same quarter tagged with end dates a few days apart (seen in old
  // NVDA filings: 2010-07-31 vs 2010-08-01). Prefer direct, then most recently filed.
  const sorted = [...out.values()].sort((a, b) => a.end.localeCompare(b.end));
  const merged = [];
  const filed = q => q.src?.filed ?? q.src?.minuend?.filed ?? q.src?.annual?.filed ?? '';
  for (const q of sorted) {
    const last = merged.at(-1);
    if (last && dayNum(q.end) - dayNum(last.end) <= 7) {
      const better = (q.direct && !last.direct) || (q.direct === last.direct && filed(q) > filed(last));
      if (better) merged[merged.length - 1] = q;
      continue;
    }
    merged.push(q);
  }
  if (additive) assignBasis(merged, facts);
  return merged;
}

/**
 * Walk back through the fiscal years. Quarters that add up to the latest filed full year are
 * on the current basis; if they add up to an earlier version only, they (and everything
 * older) are on a previous basis; if they add up to nothing filed, they are not comparable.
 */
function assignBasis(qs, facts) {
  const years = facts.filter(f => within(f.days, ANNUAL)).sort((a, b) => b.end.localeCompare(a.end));
  let basis = 0;
  qs.forEach(q => { q.basis = 0; });
  for (const fy of years) {
    const inside = qs.filter(q => dayNum(q.start) >= dayNum(fy.start) - 7 && dayNum(q.end) <= dayNum(fy.end) + 7);
    if (inside.length === 4) {
      const sum = inside.reduce((s, q) => s + q.val, 0), scale = inside.reduce((s, q) => s + Math.abs(q.val), 0);
      const ok = v => near(sum, v, scale, 0.005);
      if (!ok(fy.val)) {
        basis++;
        if (!fy.versions.some(v => ok(v.val))) { inside.forEach((q, i) => { q.basis = 'mixed-' + fy.end + '-' + i; }); continue; }
      }
    }
    inside.forEach(q => { q.basis = basis; });
  }
  const oldest = years.at(-1);
  if (oldest) qs.filter(q => q.end < oldest.start).forEach(q => { q.basis = basis; });
}

/** May two quarters be compared? Same basis, or both values stand side by side in one filing. */
export function comparable(a, b) {
  if (!a || !b) return false;
  if (a.basis === b.basis) return true;
  const va = a.src?.versions ?? [], vb = b.src?.versions ?? [];
  return va.some(x => near(x.val, a.val, a.val) && vb.some(y => y.accn && y.accn === x.accn && near(y.val, b.val, b.val)));
}

export function annuals(facts) {
  return facts.filter(f => within(f.days, ANNUAL))
    .map(f => ({ start: f.start, end: f.end, val: f.val, src: f }))
    .sort((a, b) => a.end.localeCompare(b.end));
}

/** Value of the series whose period ends ~one year before `end` (±10 days). */
export function yearAgo(series, end) {
  const target = dayNum(end) - 365;
  let hit = null;
  for (const p of series) {
    const d = Math.abs(dayNum(p.end) - target);
    if (d <= 10 && (!hit || d < Math.abs(dayNum(hit.end) - target))) hit = p;
  }
  return hit;
}

export function growthPct(cur, prev) {
  if (!finite(cur) || !finite(prev) || prev <= 0) return null;
  return (cur / prev - 1) * 100;
}

/** Trailing twelve months ending at `end`: 4 contiguous quarters spanning ~1 year. */
export function ttm(qs, end) {
  const i = qs.findIndex(q => q.end === end);
  if (i < 3) return null;
  const four = qs.slice(i - 3, i + 1);
  for (let k = 1; k < 4; k++) {
    if (four[k].basis !== four[0].basis) return null; // never add values across a restatement
    const gap = dayNum(four[k].start) - dayNum(four[k - 1].end);
    if (gap < 0 || gap > 4) return null;
  }
  const days = dayNum(four[3].end) - dayNum(four[0].start) + 1;
  if (!within(days, ANNUAL)) return null;
  return { start: four[0].start, end, val: four.reduce((s, q) => s + q.val, 0), derived: four.some(q => q.derived), basis: four[0].basis };
}

/**
 * Diluted GAAP EPS and diluted shares per quarter on today's share basis, and TTM EPS.
 * Q4: filed in XBRL -> the company's earnings release -> null. Never a subtraction.
 * source: 'filed' | 'earnings-release'; TTM basis: 'fiscal-year' | 'sum-of-quarters' |
 * 'estimated' (TTM net income / average diluted shares, when a quarter's EPS is missing).
 */
export function epsData(companyfacts) {
  const splits = stockSplits(companyfacts);
  const load = (tags, unit, kind) => adjustForSplits(factsForTags(companyfacts, tags, unit), splits, kind);
  const epsFacts = load(CONCEPTS.epsDiluted, 'USD/shares', 'perShare');
  const shareFacts = load(CONCEPTS.dilutedShares, 'shares', 'shares');
  const extra = disclosedQ4(companyfacts?.cik).map(d => ({ ...d, ...Object.fromEntries([
    ['epsDiluted', 'perShare'], ['dilutedShares', 'shares']].map(([k, kind]) =>
    [k, adjustForSplits([{ val: d[k], filed: d.filed }], splits, kind)[0].val])) }));
  const series = (facts, key) => {
    const qs = quarters(facts, { additive: false }).map(q => ({ start: q.start, end: q.end, val: q.val, source: 'filed',
      filed: q.src.filed, accn: q.src.accn, splitFactor: q.src.splitFactor ?? 1 }));
    for (const d of extra) if (!qs.some(q => q.end === d.end))
      qs.push({ start: null, end: d.end, val: d[key], source: 'earnings-release', filed: d.filed, accn: d.accn, splitFactor: 1 });
    return qs.sort((a, b) => a.end.localeCompare(b.end));
  };
  const eps = series(epsFacts, 'epsDiluted'), shares = series(shareFacts, 'dilutedShares');
  const fy = annuals(epsFacts);
  const income = quarters(netIncomeFacts(companyfacts));
  const ttmEps = end => {
    const year = fy.find(a => a.end === end);
    if (year) return { val: year.val, basis: 'fiscal-year' };
    const ni = ttm(income, end);
    const inWindow = list => ni ? list.filter(q => q.end >= ni.start && q.end <= end) : list.filter(q => q.end <= end && dayNum(end) - dayNum(q.end) < 300);
    const four = inWindow(eps);
    if (four.length === 4) return { val: four.reduce((s, q) => s + q.val, 0), basis: 'sum-of-quarters' };
    const sh = inWindow(shares);
    if (!ni || sh.length < 3) return null;
    return { val: ni.val / (sh.reduce((s, q) => s + q.val, 0) / sh.length), basis: 'estimated' };
  };
  return { eps, shares, splits, ttmEps };
}

const round = (v, d = 1) => finite(v) ? Math.round(v * 10 ** d) / 10 ** d : null;
const pct = (num, den) => finite(num) && finite(den) && den > 0 ? (num / den) * 100 : null;

function provenance(q) {
  const of = v => v && { tag: v.tag, form: v.form, accn: v.accn, filed: v.filed };
  const versions = q.src?.versions ?? [];
  const revisions = versions.filter((v, i) => i === 0 || v.val !== versions[i - 1].val)
    .map(v => ({ val: v.val, filed: v.filed, accn: v.accn }));
  return { method: q.direct ? 'filed' : q.method, basis: q.basis,
    from: q.direct ? [of(q.src)] : [of(q.src.minuend ?? q.src.annual), of(q.src.subtrahend)].filter(Boolean),
    ...(revisions.length > 1 ? { revisions } : {}) };
}

/**
 * Build the corrected quarterly table and headline metrics.
 * @returns {{quarters: object[], annual: object[], latest: object|null, definitions: object}}
 */
export function analyzeFacts(companyfacts) {
  const series = {};
  for (const metric of Object.keys(CONCEPTS)) {
    const facts = durationFacts(companyfacts, metric);
    series[metric] = { q: quarters(facts, { additive: ADDITIVE.has(metric) }), a: annuals(facts) };
  }
  const bank = isNetInterestReporter(companyfacts);
  if (bank) for (const m of ['costOfRevenue', 'grossProfit', 'capex']) series[m] = { q: [], a: [] };
  const perShare = epsData(companyfacts);
  series.epsDiluted.q = perShare.eps;
  const rev = series.revenue.q.filter(q => !(q.derived && q.val <= 0));
  const priorYear = (metric, end) => {
    const list = metric === 'revenue' ? rev : series[metric].q;
    const prev = yearAgo(list, end);
    return comparable(list.find(q => q.end === end), prev) ? prev : null;
  };
  const sameBasis = (a, b) => (a && b && a.basis === b.basis ? b : null);
  const at = (metric, end) => series[metric].q.find(q => q.end === end) ?? null;
  const rows = rev.map(r => {
    const ocf = at('operatingCashFlow', r.end), cap = at('capex', r.end);
    const op = at('operatingIncome', r.end), gp = at('grossProfit', r.end), ni = at('netIncome', r.end);
    const eps = at('epsDiluted', r.end);
    const fcf = ocf && cap ? ocf.val - cap.val : null;
    const prev = priorYear('revenue', r.end);
    const revTtm = ttm(rev, r.end), revTtmPrev = prev ? sameBasis(revTtm, ttm(rev, prev.end)) : null;
    const fcfTtmParts = ['operatingCashFlow', 'capex'].map(m => ttm(series[m].q, r.end));
    const fcfTtm = fcfTtmParts.every(Boolean) ? fcfTtmParts[0].val - fcfTtmParts[1].val : null;
    const opTtm = ttm(series.operatingIncome.q, r.end);
    const sbcTtm = ttm(series.shareBasedComp.q, r.end);
    const opPrev = yearAgo(series.operatingIncome.q, r.end);
    const opTtmPrev = opPrev ? sameBasis(opTtm, ttm(series.operatingIncome.q, opPrev.end)) : null;
    const epsTtm = perShare.ttmEps(r.end);
    const epsPrev = yearAgo(series.epsDiluted.q, r.end);
    const cogs = at('costOfRevenue', r.end);
    const cogsTtm = ttm(series.costOfRevenue.q, r.end);
    const opYoY = growthPct(op?.val, priorYear('operatingIncome', r.end)?.val);
    const revYoY = growthPct(r.val, prev?.val);
    const revTtmYoY = growthPct(revTtm?.val, revTtmPrev?.val);
    const opTtmYoY = growthPct(opTtm?.val, opTtmPrev?.val);
    return {
      start: r.start, end: r.end, revenueDerived: r.derived,
      filed: r.src?.filed ?? r.src?.minuend?.filed ?? r.src?.annual?.filed ?? null,
      form: r.src?.form ?? r.src?.minuend?.form ?? r.src?.annual?.form ?? null,
      revenue: r.val, grossProfit: gp?.val ?? null, operatingIncome: op?.val ?? null,
      netIncome: ni?.val ?? null, epsDiluted: eps ? round(eps.val, 4) : null, epsDilutedSource: eps?.source ?? null,
      dilutedShares: perShare.shares.find(q => q.end === r.end)?.val ?? null,
      netIncomeContinuing: at('netIncomeContinuing', r.end)?.val ?? null,
      // Where the revenue figure comes from; `revisions` lists every different value filed for the period.
      provenance: provenance(r),
      operatingCashFlow: ocf?.val ?? null, capex: cap?.val ?? null, fcf,
      costOfRevenue: cogs?.val ?? null,
      costRatioPct: round(pct(cogs?.val, r.val)), costRatioTtmPct: round(pct(cogsTtm?.val, revTtm?.val)),
      operatingLeverageQ: finite(opYoY) && finite(revYoY) && revYoY >= 1 ? round(opYoY / revYoY, 2) : null,
      operatingMarginTtmPct: round(pct(opTtm?.val, revTtm?.val)),
      operatingIncomeTtmPrev: opTtmPrev?.val ?? null,
      grossMarginPct: round(pct(gp?.val, r.val)), operatingMarginPct: round(pct(op?.val, r.val)),
      fcfMarginPct: round(pct(fcf, r.val)),
      revenueYoYPct: round(revYoY),
      revenueTtm: revTtm?.val ?? null, revenueTtmYoYPct: round(revTtmYoY),
      operatingIncomeTtm: opTtm?.val ?? null, fcfTtm, shareBasedCompTtm: sbcTtm?.val ?? null,
      fcfMarginTtmPct: round(pct(fcfTtm, revTtm?.val)),
      epsDilutedTtm: epsTtm ? round(epsTtm.val, 2) : null, epsDilutedTtmBasis: epsTtm?.basis ?? null,
      epsDilutedYoYPct: round(growthPct(eps?.val, epsPrev?.val)),
      ruleOf40: finite(revTtmYoY) && finite(pct(fcfTtm, revTtm?.val)) ? round(revTtmYoY + pct(fcfTtm, revTtm.val)) : null,
      ruleOf40Legacy: finite(revYoY) && finite(pct(op?.val, r.val)) ? round(revYoY + pct(op.val, r.val)) : null,
      operatingLeverage: finite(opTtmYoY) && finite(revTtmYoY) && revTtmYoY >= 1 ? round(opTtmYoY / revTtmYoY, 2) : null
    };
  });
  rows.forEach((row, i) => {
    const prior = rows.slice(0, i).reverse().find(r => dayNum(row.end) - dayNum(r.end) <= 100);
    row.revenueYoYAccelPts = finite(row.revenueYoYPct) && finite(prior?.revenueYoYPct)
      ? round(row.revenueYoYPct - prior.revenueYoYPct) : null;
  });
  return {
    quarters: rows,
    annual: series.revenue.a.map(a => ({ start: a.start, end: a.end, revenue: a.val, accn: a.src.accn, filed: a.src.filed,
      operatingIncome: series.operatingIncome.a.find(x => x.end === a.end)?.val ?? null,
      netIncome: series.netIncome.a.find(x => x.end === a.end)?.val ?? null })),
    latest: rows.at(-1) ?? null,
    annualFlows: Object.fromEntries(['buyback', 'stockIssued', 'netIncome', 'operatingIncome'].map(m =>
      [m, series[m].a.map(a => ({ end: a.end, val: a.val }))])),
    balance: Object.fromEntries(Object.keys(INSTANT_CONCEPTS).map(m => [m, latestInstant(companyfacts, m)])),
    shares: sharesOutstanding(companyfacts),
    restatedRevenueEnds: [...restatedPeriods(companyfacts, 'revenue')].sort(),
    dilutedSharesSeries: perShare.shares.map(q => ({ end: q.end, val: q.val })),
    latestDilutedShares: perShare.shares.at(-1)?.val ?? null,
    splits: perShare.splits,
    netInterestReporter: bank,
    definitions: {
      quarter: '80〜100日の会計期間。10-Qの単独四半期値、またはYTD累計の差分（Q4＝通期−9か月、CFの各四半期）。derived=trueは差分で算出',
      dedupe: '同一期間の値は最新提出（修正報告・後年の比較表示を含む）を採用',
      yoy: '同じ指標の約1年前（期末日±10日）の四半期と比較。前年が0以下・欠損ならnull',
      ttm: '連続する4四半期の合計（期間350〜380日）。欠けがあればnull',
      eps: '希薄化後EPS（GAAP、非継続事業を含む総額、現在の株数基準）。第4四半期は決算発表資料の開示値（epsDilutedSource=earnings-release）で、開示値がない企業は欠損。通期EPSからの引き算はしない。TTMは会計年度末なら通期EPS、4四半期そろえば合計、足りなければ「TTM純利益÷平均希薄化後株数」の推定（epsDilutedTtmBasis=estimated）',
      restatement: '事業売却等で修正再表示された期間は、同じ基準の値どうしでだけ差分・成長率・TTMを計算する。四半期の修正後の値が提出されていない期間は、修正前の値のまま表示し、基準の違う期間との比較は欠損にする',
      fcf: '営業CF − 設備投資（PaymentsToAcquirePropertyPlantAndEquipment）。どちらか欠損ならnull',
      ruleOf40: 'TTM売上成長率(%) + TTM FCFマージン(%)',
      ruleOf40Legacy: '旧アプリ互換：単四半期の前年同期比売上成長率 + 同四半期のGAAP営業利益率',
      operatingLeverage: 'TTM営業利益成長率 ÷ TTM売上成長率（売上成長率1%未満はnull）。operatingLeverageQは単四半期の前年比どうし',
      costRatio: '売上原価（CostOfRevenue / CostOfGoodsAndServicesSold）÷ 売上',
      bank: '純収益（支払利息控除後）で報告する銀行型の企業は、原価率・粗利率・設備投資・FCF・Rule of 40を該当なし（null）とする'
    }
  };
}
