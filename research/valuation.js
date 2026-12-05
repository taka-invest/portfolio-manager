'use strict';
// Valuation Lab engine (docs/research/VALUATION_ENGINE_PLAN.md, V1). Pure functions: no
// network, storage, clock or DOM, and nothing here writes to the portfolio or trade plans.
// Units: USD, shares, ratios (0.35 = 35%). A value that cannot be computed is null with a
// Japanese `reason`; a missing input is never treated as 0.
// Results are arithmetic on the caller's assumptions, not an objective fair price.
((root) => {
  const ENGINE_VERSION = '1.0.0';
  const DAY = 86400000;
  const finite = v => typeof v === 'number' && Number.isFinite(v);
  const positive = v => finite(v) && v > 0;
  const sum = list => list.reduce((s, v) => s + v, 0);
  const mean = list => sum(list) / list.length;
  const fail = (reason, extra = {}) => ({ ...extra, reason });

  // ── 1. Mechanical extrapolation of revenue ──────────────────────────────

  /** Latest run of consecutive quarters on one reporting basis (oldest first). */
  function comparableTail(quarters) {
    const out = [];
    for (const q of [...(quarters ?? [])].sort((a, b) => b.end.localeCompare(a.end))) {
      const newer = out[0];
      if (!positive(q.revenue)) break;
      if (newer && ((Date.parse(newer.end) - Date.parse(q.end)) / DAY > 105 || newer.basis !== q.basis)) break;
      out.unshift({ end: q.end, revenue: q.revenue, basis: q.basis, source: 'actual' });
    }
    return out;
  }

  /** Average seasonal deviation of log QoQ growth per quarter position (2 years), or null. */
  function seasonality(values) {
    if (values.length < 9) return null;
    const r = values.slice(-9).map((v, i, a) => (i ? Math.log(v / a[i - 1]) : 0)).slice(1);
    const years = [r.slice(0, 4), r.slice(4)].map(y => y.map(v => v - mean(y)));
    const offsets = [0, 1, 2, 3].map(i => (years[0][i] + years[1][i]) / 2);
    return { offsets, last: r[7], strong: Math.max(...offsets) - Math.min(...offsets) > 0.1 };
  }

  const MODELS = {
    A: '通期の前年比を維持', B: '直近四半期の前年比を維持', C: '直近の四半期成長率を複利で維持',
    D: '会社ガイダンスの四半期成長率を複利で維持', E: '直近4四半期の前年比の平均を維持',
    F: '通期の前年比を逓減', G: '季節性を除いた四半期成長率を維持'
  };

  /**
   * Next fiscal year's revenue under models A-G. Actual quarters, then the company's guidance
   * for the next quarter, are used as they are; only later quarters are extrapolated.
   * fin: { quarters: [{end, revenue, basis}], annual: [{end, revenue}] } (SEC, oldest first)
   * guidance: revenue of the quarter after the latest actual one, or null
   */
  function extrapolate(fin, { guidance = null, keep = 0.7 } = {}) {
    const actual = comparableTail(fin?.quarters);
    const year = fin?.annual?.at(-1), last = actual.at(-1);
    if (actual.length < 5 || !year) return fail('同じ基準の四半期売上が5期分そろわない', { models: {} });
    const done = actual.filter(q => q.end > year.end).length;
    if (done > 3 || (done === 0 && last.end !== year.end)) return fail('会計年度の区切りを確認できない', { models: {} });
    if (guidance !== null && !positive(guidance)) return fail('ガイダンスの売上が正の数ではない', { models: {} });

    // The base year is the one in progress, or the one just completed.
    const inYear = done === 0 ? 4 : done, start = actual.length - inYear;
    const known = guidance === null ? actual : [...actual, { end: null, revenue: guidance, source: 'guidance' }];
    const yoy = (list, i) => (i >= 4 ? list[i].revenue / list[i - 4].revenue - 1 : null);
    /** Fill up to the end of next year; known quarters are never replaced. */
    const run = step => {
      const list = [...known];
      while (list.length < start + 8) list.push({ end: null, revenue: step(list), source: 'model' });
      return { base: list.slice(start, start + 4), next: list.slice(start + 4, start + 8) };
    };
    const total = list => sum(list.map(q => q.revenue));
    const recentYoY = yoy(actual, actual.length - 1), knownYoY = yoy(known, known.length - 1);
    const base = run(list => list.at(-4).revenue * (1 + knownYoY)).base;
    const baseRevenue = total(base);
    // Prior year from its quarters, so that a restatement never mixes two bases.
    const growth = start >= 4 ? baseRevenue / total(actual.slice(start - 4, start)) - 1 : null;

    const byRate = rate => (finite(rate) ? { growth: rate, revenue: baseRevenue * (1 + rate), baseRevenue }
      : fail('前年と比べられる売上がない', { growth: null, revenue: null, baseRevenue }));
    const byQuarter = (step, reason) => {
      if (!step) return fail(reason, { growth: null, revenue: null, baseRevenue });
      const r = run(step), b = total(r.base), n = total(r.next);
      return { growth: n / b - 1, revenue: n, baseRevenue: b, quarters: r.next };
    };
    const qoq = last.revenue / actual.at(-2).revenue - 1;
    const guided = guidance === null ? null : guidance / last.revenue - 1;
    const season = seasonality(known.map(q => q.revenue));
    const yoys = [1, 2, 3, 4].map(i => yoy(actual, actual.length - i));
    const models = {
      A: byRate(growth),
      B: byRate(recentYoY),
      C: byQuarter(list => list.at(-1).revenue * (1 + qoq)),
      D: byQuarter(guided === null ? null : list => list.at(-1).revenue * (1 + guided), '会社ガイダンスがない'),
      E: byRate(yoys.every(finite) ? mean(yoys) : null),
      F: byRate(finite(growth) && finite(keep) ? growth * keep : null),
      G: byQuarter(season && (list => list.at(-1).revenue *
        Math.exp(season.last - season.offsets[3] + season.offsets[(list.length - known.length) % 4])), '季節性の計算に必要な9四半期がない')
    };
    if (season?.strong) for (const k of ['C', 'D']) models[k].warning = '四半期ごとの季節変動が大きく、複利計算は過大・過小になりやすい';
    const baseYear = Number((done === 0 ? year.end : new Date(Date.parse(year.end) + 365 * DAY).toISOString()).slice(0, 4));
    return { baseFiscalYear: baseYear, fiscalYear: baseYear + 1, baseRevenue, baseQuarters: base, growth, keep, models, reason: null };
  }

  // ── 2. Earnings per share: explicit simple / detailed mode ──────────────

  /** One year's earnings. Only inputs[mode] is read; the other mode's inputs never matter. */
  function earnings(revenue, mode, inputs) {
    if (!positive(revenue)) return fail('売上が正の数ではない');
    if (mode === 'simple') {
      const { netMargin } = inputs?.simple ?? {};
      return finite(netMargin) ? { netIncome: revenue * netMargin, reason: null } : fail('純利益率が未入力');
    }
    if (mode !== 'detailed') return fail('計算モードが不明');
    const { operatingMargin, nonOperatingIncome, effectiveTaxRate, commonShareholderAdjustments } = inputs?.detailed ?? {};
    if (![operatingMargin, nonOperatingIncome, effectiveTaxRate, commonShareholderAdjustments].every(finite)) return fail('詳細モードの入力が不足');
    if (effectiveTaxRate >= 1) return fail('実効税率が100%以上');
    const operatingIncome = revenue * operatingMargin, pretax = operatingIncome + nonOperatingIncome;
    // No tax benefit is assumed on a loss. Adjustments are added (preferred dividends and
    // noncontrolling interests are negative numbers).
    const tax = pretax > 0 ? pretax * effectiveTaxRate : 0;
    return { operatingIncome, pretax, tax, netIncome: pretax - tax + commonShareholderAdjustments, reason: null };
  }

  /** Diluted weighted-average shares: entered directly, or last year's count × (1 + change). */
  function dilutedShares(prev, own) {
    const v = own?.dilutedWeightedAverageShares ?? (finite(own?.shareChange) && positive(prev) ? prev * (1 + own.shareChange) : null);
    return positive(v) ? v : null;
  }

  /**
   * base: { fiscalYear, revenue, dilutedShares }; years: [{ fiscalYear, revenueGrowth, simple, detailed }]
   * epsBasis: 'GAAP' | 'Non-GAAP' - which kind of earnings the margins describe.
   */
  function project(base, { mode, epsBasis = 'GAAP', years }) {
    let revenue = base?.revenue, shares = base?.dilutedShares, fy = base?.fiscalYear;
    return (years ?? []).map(y => {
      const row = { fiscalYear: y.fiscalYear, mode, epsBasis, revenue: null, netIncome: null, shares: null, eps: null };
      const usable = positive(revenue) && finite(y.revenueGrowth) && y.revenueGrowth > -1;
      const consecutive = y.fiscalYear === fy + 1;
      revenue = usable && consecutive ? revenue * (1 + y.revenueGrowth) : null;
      fy = y.fiscalYear;
      row.shares = shares = dilutedShares(shares, y[mode]);
      if (!consecutive) return fail('会計年度が連続していない', row);
      if (!usable) return fail('売上または売上成長率が不正', row);
      const e = earnings(revenue, mode, y[mode] ? { [mode]: y[mode] } : {});
      if (e.reason) return fail(e.reason, { ...row, revenue });
      if (shares === null) return fail('希薄化後株数が正の数ではない', { ...row, ...e, revenue });
      return { ...row, ...e, revenue, shares, eps: e.netIncome / shares };
    });
  }

  /** The same plan at several effective tax rates (detailed mode only). */
  function taxSensitivity(base, plan, rates) {
    if (plan?.mode !== 'detailed') return [];
    return rates.map(rate => ({ rate, years: project(base, { ...plan,
      years: plan.years.map(y => ({ ...y, detailed: { ...y.detailed, effectiveTaxRate: rate } })) }) }));
  }
  /** What a net margin implies about tax and non-operating items together (0.04 = 4%). */
  const impliedBurden = (operatingMargin, netMargin) => (positive(operatingMargin) && finite(netMargin) ? 1 - netMargin / operatingMargin : null);

  // ── 3. PER: every figure carries its earnings period and accounting basis ─

  const PER_BASIS = {
    nowTtm: '現時点のTTM PER', nowNextFy: '現時点の翌年度EPS基準PER', ntm: 'NTM Forward PER',
    evalNextFy: '評価時点の翌年度EPS基準PER', evalTtm: '評価時点のTTM PER（評価年度のEPS基準）'
  };
  /** A PER with its definition; null value when EPS is zero or negative. */
  function per(price, eps, basis, accounting) {
    if (!PER_BASIS[basis]) return fail('PERの定義が不明', { value: null });
    const value = positive(price) && positive(eps) ? price / eps : null;
    return { value, basis, accounting, reason: value ? null : !finite(eps) ? 'EPSが未取得' : eps <= 0 ? '赤字またはEPSがゼロのためPERは算出不可' : '株価が未取得' };
  }
  /** Empty when two PERs may be compared; otherwise why not. */
  function perMismatch(a, b) {
    const out = [];
    if (a?.basis !== b?.basis) out.push(`利益の期間が違う（${PER_BASIS[a?.basis] ?? '不明'}／${PER_BASIS[b?.basis] ?? '不明'}）`);
    if (a?.accounting !== b?.accounting) out.push(`会計基準が違う（${a?.accounting ?? '不明'}／${b?.accounting ?? '不明'}）`);
    return out;
  }
  /** Method A, stress test for comparing stocks: always starts from today's next-year GAAP PER. */
  function compressedPer(start, compression) {
    if (start?.basis !== 'nowNextFy' || start?.accounting !== 'GAAP') return fail('起点は現時点の翌年度EPS基準PER（GAAP）に限る', { value: null });
    if (!positive(start.value)) return fail(start.reason ?? '起点のPERが計算できない', { value: null });
    if (!finite(compression) || compression < 0 || compression >= 1) return fail('圧縮率は0以上1未満', { value: null });
    return { value: start.value * (1 - compression), basis: 'evalNextFy', accounting: 'GAAP', method: 'compression', stressTest: true, reason: null };
  }
  /** Method B: the owner's own multiple, with the reasoning behind it. */
  function ownPer(value, { basis = 'evalNextFy', accounting = 'GAAP', rationale } = {}) {
    if (!positive(value)) return fail('PERは正の数で入力する', { value: null });
    if (!rationale?.trim()) return fail('PERの根拠が未入力', { value: null });
    return { value, basis, accounting, method: 'own', rationale, reason: null };
  }
  /** Method C, reference only. `sampling` ('quarter-end' | 'daily') applies to every value. */
  function pastPer(values, { sampling, basis = 'nowTtm', accounting = 'GAAP', current = null }) {
    if (!['quarter-end', 'daily'].includes(sampling)) return fail('四半期末か日次かの指定が必要', { count: 0 });
    const v = (values ?? []).filter(positive).sort((a, b) => a - b), n = v.length;
    if (!n) return fail('正のPERがない', { count: 0 });
    return { count: n, excluded: (values?.length ?? 0) - n, sampling, basis, accounting, mean: mean(v),
      median: n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2, min: v[0], max: v[n - 1],
      percentile: positive(current) ? v.filter(x => x <= current).length / n : null, reason: null };
  }

  // ── 4. Scenario price, matrix, reverse valuation ────────────────────────

  /**
   * Price at the end of fiscal year `evalFiscalYear`. The PER's definition decides which
   * year's EPS is used: evalNextFy -> the following year, evalTtm -> the evaluation year.
   */
  function scenarioPrice(years, { evalFiscalYear, per: m, price = null, projectedOutstandingShares = null, valuationMethod = 'forwardPe' }) {
    const out = { price: null, upside: null, marketCap: null, evalFiscalYear, valuationMethod };
    if (valuationMethod !== 'forwardPe') return fail('未対応の評価方式', out);
    if (!positive(m?.value)) return fail(m?.reason ?? 'PERが未入力', out);
    const offset = { evalNextFy: 1, evalTtm: 0 }[m.basis];
    if (offset === undefined) return fail('評価時点のPERではない', out);
    const at = fy => (years ?? []).find(y => y.fiscalYear === fy);
    const used = at(evalFiscalYear + offset);
    if (!used) return fail(`${evalFiscalYear + offset}年度のEPSがない`, out);
    if (used.epsBasis !== m.accounting) return fail('EPSとPERの会計基準が違う', out);
    if (!finite(used.eps)) return fail(used.reason ?? 'EPSが計算できない', out);
    if (used.eps <= 0) return fail('赤字またはEPSがゼロのため、PERでは評価できない', out);
    const value = used.eps * m.value, equivalent = fy => (positive(at(fy)?.eps) ? value / at(fy).eps : null);
    return { ...out, price: value, epsFiscalYear: used.fiscalYear, eps: used.eps,
      upside: positive(price) ? value / price - 1 : null,
      marketCap: positive(projectedOutstandingShares) ? value * projectedOutstandingShares : null,
      // The same price expressed in the other definition; not independent evidence.
      equivalentPer: { evalTtm: equivalent(evalFiscalYear), evalNextFy: equivalent(evalFiscalYear + 1) }, reason: null };
  }

  /** Rows = PER, columns = EPS. Cells are null for EPS <= 0. */
  function epsPerMatrix(epsList, perList, price = null) {
    return perList.map(p => epsList.map(e => {
      const value = positive(e) && positive(p) ? e * p : null;
      return { eps: e, per: p, price: value, upside: value && positive(price) ? value / price - 1 : null };
    }));
  }

  /**
   * What must be true for `targetPrice`, given a PER on one year's EPS.
   * plan: { mode, simple|detailed, shares }; baseRevenue is the revenue `years` years earlier.
   * plannedRevenue / plannedEps (optional) give the required net margin / PER instead.
   */
  function requiredFor({ targetPrice, per: multiple, plan, baseRevenue, years = 1, plannedRevenue = null, plannedEps = null }) {
    const out = { targetPrice, per: multiple, eps: null, netIncome: null, revenue: null, growth: null, netMargin: null,
      requiredPer: positive(targetPrice) && positive(plannedEps) ? targetPrice / plannedEps : null };
    if (!positive(targetPrice) || !positive(multiple)) return fail('株価とPERは正の数で入力する', out);
    if (!positive(plan?.shares)) return fail('希薄化後株数が正の数ではない', out);
    out.eps = targetPrice / multiple;
    out.netIncome = out.eps * plan.shares;
    if (positive(plannedRevenue)) out.netMargin = out.netIncome / plannedRevenue;
    let revenue = null;
    if (plan.mode === 'simple') revenue = out.netIncome / plan.simple?.netMargin;
    if (plan.mode === 'detailed') {
      const d = plan.detailed ?? {};
      const pretax = (out.netIncome - d.commonShareholderAdjustments) / (1 - d.effectiveTaxRate);
      if (pretax > 0 && d.effectiveTaxRate < 1) revenue = (pretax - d.nonOperatingIncome) / d.operatingMargin;
    }
    if (!positive(revenue)) return fail('この利益率の入力では必要売上を計算できない', out);
    const growth = positive(baseRevenue) && positive(years) ? (revenue / baseRevenue) ** (1 / years) - 1 : null;
    return { ...out, revenue, growth, reason: null };
  }

  /** Required revenue growth for several upsides (0 = today's price) and PERs. */
  function requiredGrowthTable({ price, upsides = [0, 0.2, 0.5, 1], pers, ...rest }) {
    return upsides.map(u => ({ upside: u, cells: pers.map(p => requiredFor({ ...rest, targetPrice: positive(price) ? price * (1 + u) : null, per: p })) }));
  }

  /**
   * EPS on the share basis of today's price. The SEC layer already restates splits that
   * appear in filings, so only those executed after the company's latest 10-Q/10-K count.
   * splits: [{ date, ratio }] (10 = 10-for-1)
   */
  function onCurrentShares(value, latestFiling, splits, asOf) {
    if (!finite(value) || !latestFiling) return null;
    return (splits ?? []).filter(s => positive(s.ratio) && s.date > latestFiling && s.date <= asOf).reduce((v, s) => v / s.ratio, value);
  }

  const api = { ENGINE_VERSION, MODELS, PER_BASIS, extrapolate, project, taxSensitivity, impliedBurden, per, perMismatch,
    compressedPer, ownPer, pastPer, scenarioPrice, epsPerMatrix, requiredFor, requiredGrowthTable, onCurrentShares };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PMValuation = api;
})(globalThis);
