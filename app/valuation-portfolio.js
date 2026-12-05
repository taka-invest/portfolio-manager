'use strict';
// 保有銘柄の横断比較：保存した前提で各銘柄を計算し直し、円建ての将来評価額を並べる純粋関数。
// Reads the portfolio; never writes holdings, target weights or trade plans, and never fills in a missing analysis.
((root) => {
  const finite = v => typeof v === 'number' && Number.isFinite(v);
  const times = (a, b) => (finite(a) && finite(b) ? a * b : null);
  const KEYS = ['bear', 'base', 'bull'];

  /** Shares held and the target weight per ticker, as stored in the portfolio. */
  function holdings(state) {
    const held = new Map();
    for (const p of state?.positions ?? []) {
      if (p.kind === 'stock' && finite(p.shares)) held.set(p.ticker, (held.get(p.ticker) ?? 0) + p.shares);
    }
    const target = new Map((state?.targets ?? []).map(t => [t.ticker, finite(t.pct) ? t.pct : null]));
    return [...new Set([...held.keys(), ...target.keys()])].map(ticker => ({ ticker, shares: held.get(ticker) ?? 0, targetPct: target.get(ticker) ?? null }));
  }

  /**
   * One ticker. `item` is { error } when it could not be read, { c: null } without a saved analysis, else
   * { c: compute(data, saved settings, price), fiscalYear, savedAt, stale }.
   */
  function row(h, item, fx) {
    if (item?.error) return { ...h, status: 'error', reason: item.error };
    if (!item?.c) return { ...h, status: 'none', reason: '保存した分析がない' };
    const c = item.c, price = finite(c.price) && c.price > 0 ? c.price : null;
    const scenarios = Object.fromEntries(KEYS.map(k => {
      const x = c.scenarios[k], p = x?.result.price > 0 ? x.result.price : null, usd = times(p, h.shares);
      return [k, { price: p, upside: p && price ? p / price - 1 : null, perYear: p ? x.perYear ?? null : null,
        reason: p ? null : x?.result.reason ?? '理論株価がない', usd, jpy: times(usd, fx) }];
    }));
    const usd = times(price, h.shares);
    const complete = price !== null && KEYS.every(k => scenarios[k].price !== null);
    return { ...h, status: complete ? 'ok' : 'partial', reason: price === null ? '株価を取得できない' : complete ? null : '理論株価がないシナリオがある',
      fiscalYear: item.fiscalYear, savedAt: item.savedAt, stale: Boolean(item.stale), price, usd, jpy: times(usd, fx), scenarios };
  }

  /**
   * Rows and the total of the held shares. Only tickers with all three scenario prices are added up, so
   * each scenario total is compared with the current value of the same shares.
   */
  function compare(list, fx) {
    const rate = finite(fx) && fx > 0 ? fx : null;
    const rows = list.map(({ holding, item }) => row(holding, item, rate))
      .sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1) || a.ticker.localeCompare(b.ticker));
    const used = rows.filter(r => r.status === 'ok' && r.shares > 0);
    const sum = get => used.reduce((a, r) => a + get(r), 0), now = sum(r => r.usd);
    const scenarios = Object.fromEntries(KEYS.map(k => {
      const usd = sum(r => r.scenarios[k].usd);
      // Per year: each ticker's own rate, weighted by today's value. Left out unless every ticker has one.
      const yearly = used.every(r => finite(r.scenarios[k].perYear)) && now > 0 ? sum(r => r.usd * r.scenarios[k].perYear) / now : null;
      return [k, { usd, jpy: times(usd, rate), upside: now > 0 ? usd / now - 1 : null, perYear: used.length ? yearly : null }];
    }));
    return { rows, fx: rate, total: { tickers: used.map(r => r.ticker), usd: now, jpy: times(now, rate), scenarios,
      years: [...new Set(used.map(r => r.fiscalYear))].sort(), left: rows.filter(r => r.shares > 0 && r.status !== 'ok').map(r => r.ticker) } };
  }

  const api = { holdings, row, compare };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PMValuationPortfolio = api;
})(globalThis);
