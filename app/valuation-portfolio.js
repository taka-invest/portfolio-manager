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
   * { c: compute(data, saved settings, price), fiscalYear, evalDate (YYYY-MM-DD), savedAt, stale }.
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
      fiscalYear: item.fiscalYear, evalDate: item.evalDate ?? null, savedAt: item.savedAt, stale: Boolean(item.stale), price, usd, jpy: times(usd, fx), scenarios };
  }

  /**
   * Rows and the total of the held shares. Only tickers with all three scenario prices are added up, so
   * each scenario total is compared with the current value of the same shares. `holding.marketUsd` is the
   * portfolio's own value of the position, used for the order and the share of the holdings covered.
   * A total of different dates is only a reference: no upside or rate is given for it.
   */
  function compare(list, fx, today = Date.now()) {
    const rate = finite(fx) && fx > 0 ? fx : null;
    // An analysis whose date has passed is not a future value any more: shown, but not added up.
    const rows = list.map(({ holding, item }) => row(holding, item, rate))
      .map(r => (r.status === 'ok' && r.evalDate && Date.parse(r.evalDate) <= today ? { ...r, status: 'expired', reason: '想定評価日を過ぎた' } : r))
      .sort((a, b) => (b.marketUsd ?? b.usd ?? -1) - (a.marketUsd ?? a.usd ?? -1) || a.ticker.localeCompare(b.ticker));
    const held = rows.filter(r => r.shares > 0), used = held.filter(r => r.status === 'ok');
    const sum = (get, from = used) => from.reduce((a, r) => a + get(r), 0);
    const dates = [...new Set(used.map(r => r.evalDate))].sort(), date = dates.length === 1 ? dates[0] : null;
    const years = date && Date.parse(date) > today ? (Date.parse(date) - today) / 864e5 / 365.25 : null;
    if (!used.length) return { rows, fx: rate, total: null, left: held.map(r => r.ticker) };
    const now = sum(r => r.usd);
    const scenarios = Object.fromEntries(KEYS.map(k => {
      const usd = sum(r => r.scenarios[k].usd), upside = date && now > 0 ? usd / now - 1 : null;
      // Per year: from the totals, over the common date. Not below one year.
      return [k, { usd, jpy: times(usd, rate), upside, perYear: upside !== null && years >= 1 ? (usd / now) ** (1 / years) - 1 : null }];
    }));
    const market = held.every(r => finite(r.marketUsd)) ? sum(r => r.marketUsd, held) : null;
    const stale = used.filter(r => r.stale);
    return { rows, fx: rate, left: held.filter(r => r.status !== 'ok').map(r => r.ticker), total: {
      tickers: used.map(r => r.ticker), usd: now, jpy: times(now, rate), scenarios, date, dates, sameDate: date !== null,
      coverage: market > 0 ? sum(r => r.marketUsd) / market : null,
      stale: stale.map(r => r.ticker), staleShare: now > 0 ? sum(r => r.usd, stale) / now : null } };
  }

  const api = { holdings, row, compare };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PMValuationPortfolio = api;
})(globalThis);
