'use strict';
// 決算後の再評価：保存した分析（履歴）と、最新の決算・現在の前提を比べる純粋関数。
// Reads a history entry as it was stored; nothing is rewritten, fetched or filled in.
((root) => {
  const finite = v => typeof v === 'number' && Number.isFinite(v);
  const DAY = 864e5;
  const ratio = (a, b) => (finite(a) && finite(b) && b !== 0 ? a / b : null);
  const times = (a, b) => (finite(a) && finite(b) ? a * b : null);       // null stays null, never 0
  const change = (a, b) => { const r = ratio(a, b); return r === null ? null : r - 1; };

  /** Index of the entry to compare with: the newest one saved before the latest results, else the newest. */
  function pick(history, latestEnd) {
    const i = history.findIndex(h => h.source.periodEnd < latestEnd);
    return i < 0 ? 0 : i;
  }

  /**
   * Are per-share figures still on the basis the entry was saved with? The same past period is compared,
   * then and now; a split moves both figures, so one is enough. false after a split or a restatement, null when it cannot be checked.
   */
  function sameShares(fin, c, snap) {
    const q = fin.quarters.find(x => x.end === snap.source.periodEnd);
    const checks = [ratio(times(q?.epsDilutedTtm, c.splitFactor), snap.base.ttm?.eps),
      snap.base.sharesSource === 'actual' ? ratio(times(q?.dilutedShares, 1 / c.splitFactor), snap.base.dilutedShares) : null].filter(finite);
    return checks.length ? checks.every(r => Math.abs(r - 1) < 0.05) : null;
  }

  /** Reported figures at the time of the entry and now. */
  function results(fin, c, snap, same) {
    const yoy = end => {
      const i = fin.quarters.findIndex(q => q.end === end), a = fin.quarters[i], b = fin.quarters[i - 4];
      return a && b && a.provenance?.basis === b.provenance?.basis ? change(a.revenue, b.revenue) : null;
    };
    const then = snap.base.ttm ?? {}, shares = end => fin.quarters.find(q => q.end === end)?.dilutedShares ?? null;
    return [
      { name: '四半期売上の前年比 ※', unit: 'rate', before: yoy(snap.source.periodEnd), now: yoy(c.latest.end) },
      { name: '営業利益率（直近12か月）', unit: 'rate', before: then.operatingMargin ?? null, now: c.ttm.operatingMargin },
      { name: '純利益率（直近12か月）', unit: 'rate', before: then.netMargin ?? null, now: c.ttm.netMargin },
      { name: 'EPS（直近12か月）', unit: 'usd', before: same !== true ? null : then.eps ?? null, now: c.ttm.eps },
      { name: '希薄化後株数 ※', unit: 'shares', before: shares(snap.source.periodEnd), now: shares(c.latest.end) }
    ];
  }

  /** Quarters the entry had to project (company guidance or extrapolation), with the revenue reported since. */
  function quarters(fin, snap) {
    const reported = fin.quarters.filter(q => q.end > snap.source.periodEnd);
    return (snap.base.quarters ?? []).filter(q => !q.end).flatMap((q, i) => {
      const a = reported[i], days = a && (Date.parse(a.end) - Date.parse(snap.source.periodEnd)) / DAY;
      return a && Math.abs(days - 91.3 * (i + 1)) < 20 ? [{ end: a.end, source: q.source, forecast: q.revenue, actual: a.revenue, error: change(a.revenue, q.revenue) }] : [];
    });
  }

  /** Fiscal years that have ended since an entry was saved: each scenario against the reported figures. */
  function years(fin, c, history) {
    return history.flatMap(h => (fin.annual ?? []).filter(a => a.end > h.source.periodEnd).flatMap(a => {
      const fy = Number(a.end.slice(0, 4)), at = key => h.outputs[key]?.years.find(y => y.fiscalYear === fy);
      if (!finite(at('base')?.revenue)) return [];
      // Only the full-year EPS of the 10-K; a sum of quarters or an estimate is not the reported figure.
      const q = sameShares(fin, c, h) === true ? fin.quarters.find(x => x.end === a.end) : null;
      const eps = q?.epsDilutedTtmBasis === 'fiscal-year' ? q.epsDilutedTtm : null;
      return [{ createdAt: h.createdAt, fiscalYear: fy, revenue: a.revenue, eps: times(eps, c.splitFactor),
        forecast: Object.fromEntries(['bear', 'base', 'bull'].map(k => [k, { revenue: at(k)?.revenue ?? null, eps: at(k)?.eps ?? null }])),
        error: change(a.revenue, at('base').revenue) }];
    }));
  }

  /**
   * Why one scenario's price moved. price = base-year revenue × later growth × net margin ÷ shares × PER, so
   * the logarithmic mean splits the difference exactly, whatever the order. Both plans are compared on the
   * same fiscal year; moving to another year is its own part.
   */
  function explain(c, snap, key) {
    const o = snap.outputs[key], n = c.scenarios[key], no = reason => ({ reason, parts: null });
    const before = o?.theoreticalPrice ?? null, after = n?.result.price ?? null;
    if (!(before > 0) || !(after > 0)) return { before, after, ...no('理論株価がそろっていない') };
    if (snap.inputs.perBasis !== c.perBasis) return { before, after, ...no('PERの定義が違う') };
    const revenueAt = (base, rows, fy) => (base.fiscalYear === fy ? base.revenue : rows.find(y => y.fiscalYear === fy)?.revenue);
    const oldAt = fy => o.years.find(y => y.fiscalYear === fy), newAt = fy => n.years.find(y => y.fiscalYear === fy);
    const year = [o.epsFiscalYear, n.epsYear].find(fy => oldAt(fy)?.eps > 0 && newAt(fy)?.eps > 0);
    if (!year) return { before, after, ...no('同じ年度の予想がない') };
    const a = oldAt(year), b = newAt(year), from = a.eps * o.per, to = b.eps * n.per.value;
    const mean = from === to ? from : (to - from) / Math.log(to / from), part = r => mean * Math.log(r);
    // The base year may have moved on since: use what the entry expected for today's base year.
    const start = revenueAt(snap.base, o.years, c.base.fiscalYear), known = start > 0 ? c.base.revenue / start : 1;
    return { before, after, reason: null, year, parts: {
      base: part(known), growth: part(b.revenue / a.revenue / known), margin: part((b.netIncome / b.revenue) / (a.netIncome / a.revenue)),
      shares: part(a.shares / b.shares), per: part(n.per.value / o.per), year: (from - before) + (after - to) } };
  }

  function review(fin, c, snap) {
    const same = sameShares(fin, c, snap), scenarios = {};
    for (const key of Object.keys(c.scenarios)) {
      scenarios[key] = same !== true ? { before: null, after: c.scenarios[key].result.price, parts: null, reason: same === null ? '株式分割の有無を確認できない' : '株式分割などで1株の基準が変わった' } : explain(c, snap, key);
    }
    return { isNew: c.latest.end > snap.source.periodEnd, sameShares: same, results: results(fin, c, snap, same), quarters: quarters(fin, snap), scenarios };
  }

  const api = { pick, review, years };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PMValuationReview = api;
})(globalThis);
