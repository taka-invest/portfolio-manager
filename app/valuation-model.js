'use strict';
// 理論株価分析：SECの実績と利用者の設定から、画面と履歴に使う値を組み立てる純粋関数。
// The arithmetic lives in research/valuation.js; nothing here touches the portfolio,
// the network or storage. Units: USD, shares, ratios. null means "not available".
((root) => {
  const V = typeof module === 'object' && module.exports ? require('../research/valuation.js') : root.PMValuation;
  const SCHEMA = 1;
  const KEYS = ['bear', 'base', 'bull', 'superBull'];
  // Where next year's actual revenue fell against each model in past filings: 10% and 90% points
  // (205 company-years, scripts/valuation-backtest.mjs), for years the model put below and above 30%
  // growth. Fast growth fails harder, so the spread follows the growth rate between the two groups' medians.
  const EXTRAPOLATION = { A: { slow: [0.913, 1.234], fast: [0.669, 1.124] }, B: { slow: [0.93, 1.231], fast: [0.656, 1.104] },
    E: { slow: [0.911, 1.226], fast: [0.638, 1.103] }, F: { slow: [0.941, 1.286], fast: [0.726, 1.246] } };
  const SLOW = 0.15, FAST = 0.5;
  // Growth kept from one year to the next. Two years ahead this came out near the median for A, B and E.
  const DECAY = 0.7;
  const STRESS = { compression: [0, 0.3, 0.5, 0.7], epsCut: [0, 0.2, 0.4] };
  const finite = v => typeof v === 'number' && Number.isFinite(v);
  const sum = list => (list.every(finite) ? list.reduce((s, v) => s + v, 0) : null);
  const ratio = (a, b) => (finite(a) && b > 0 ? a / b : null);
  const clone = v => JSON.parse(JSON.stringify(v));
  const round = (v, d) => (finite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

  /** Income of continuing operations where the company reports it separately. */
  const income = q => q.netIncomeContinuing ?? q.netIncome;

  /** Facts the calculation starts from. settings supply the confirmed guidance and own figures. */
  function facts(fin, settings = null) {
    const quarters = fin.quarters ?? [], latest = quarters.at(-1) ?? null, own = settings?.base ?? {};
    const guided = own.guidance?.afterQuarter === latest?.end ? own.guidance?.revenue ?? null : null;
    const ext = V.extrapolate({ annual: fin.annual, quarters: quarters.map(q => ({ end: q.end, revenue: q.revenue, basis: q.provenance?.basis })) }, { guidance: guided });
    const warnings = [];
    if (own.guidance && guided === null) warnings.push('保存した会社予想は、すでに決算が出た四半期のものなので使っていません');
    // An own base year counts only while it is still the year in progress.
    const useOwn = finite(own.revenue) && own.fiscalYear >= 2000 && (!ext.baseFiscalYear || ext.baseFiscalYear === own.fiscalYear);
    if (finite(own.revenue) && !useOwn) warnings.push('手入力の基準売上は、会計年度が違うので使っていません');

    const last4 = quarters.slice(-4);
    const contiguous = last4.length === 4 && (Date.parse(last4[3].end) - Date.parse(last4[0].end)) / 864e5 < 290
      && last4.every(q => q.provenance?.basis === latest.provenance?.basis);
    const ttm = k => (contiguous ? sum(last4.map(k)) : null);
    const revenue = ttm(q => q.revenue), operatingIncome = ttm(q => q.operatingIncome), netIncome = ttm(income);
    // Splits executed after the latest filing change today's share count but not the filed one.
    const splits = fin.splits?.list ?? null;
    const factor = V.onCurrentShares(1, latest?.filed, splits, (fin.source?.retrievedAt ?? '').slice(0, 10)) ?? 1;
    if (latest && !splits) warnings.push('最新の決算書の後に株式分割があったかを確認できていません');
    const filedShares = latest?.dilutedShares > 0 ? latest.dilutedShares / factor : null;
    const yearAgo = quarters.at(-5)?.dilutedShares;
    const change = latest?.dilutedShares > 0 && yearAgo > 0 ? latest.dilutedShares / yearAgo - 1 : null;
    const release = fin.guidance?.filingDate, newer = latest && release && (Date.parse(release) - Date.parse(latest.end)) / 864e5 > 91;
    if (newer) warnings.push(`${release}に新しい決算が発表されています。SECの財務データ（${latest.end}まで）にはまだ入っていません`);
    if (factor !== 1) warnings.push('最新の決算書の後に株式分割がありました。手入力の株数とPERの前提を確認してください');
    return {
      ext, warnings, latest, splitFactor: factor,
      // Guidance for the quarter after the latest reported one; the owner confirms it before use.
      guidance: newer ? [] : (fin.guidance?.revenue ?? []).filter(g => g.period === 'quarter' && !g.segment),
      base: {
        fiscalYear: useOwn ? own.fiscalYear : ext.baseFiscalYear ?? null,
        revenue: useOwn ? own.revenue : ext.baseRevenue ?? null,
        source: useOwn ? 'own' : 'sec',
        quarters: useOwn ? [] : (ext.baseQuarters ?? []),
        dilutedShares: own.dilutedShares ?? filedShares, sharesSource: own.dilutedShares ? 'own' : 'actual'
      },
      ttm: { revenue, operatingIncome, netIncome, operatingMargin: ratio(operatingIncome, revenue), netMargin: ratio(netIncome, revenue),
        eps: finite(latest?.epsDilutedTtm) ? latest.epsDilutedTtm * factor : null },
      // A jump such as an IPO says nothing about the coming years.
      shareChange: finite(change) && Math.abs(change) < 0.5 ? change : null
    };
  }

  /** Fiscal years whose inputs the evaluation needs. */
  function yearsNeeded(baseYear, settings) {
    const end = settings.fiscalYear + (settings.perBasis === 'evalNextFy' ? 1 : 0), out = [];
    for (let y = baseYear + 1; finite(baseYear) && y <= end && out.length < 5; y++) out.push(y);
    return out;
  }
  const blankYear = fiscalYear => ({ fiscalYear, revenueGrowth: null, simple: { netMargin: null, shareChange: null },
    detailed: { operatingMargin: null, nonOperatingIncome: null, effectiveTaxRate: null, commonShareholderAdjustments: null,
      dilutedWeightedAverageShares: null, projectedOutstandingShares: null } });

  /**
   * Starting values taken from reported figures. Growth and PER decide the result, so the owner
   * chooses them; what the filings do not give (tax rate, non-operating items) also stays empty.
   */
  function defaults(fin) {
    const f = facts(fin), baseYear = f.base.fiscalYear ?? Number((f.latest?.end ?? fin.source.retrievedAt).slice(0, 4));
    const scenario = () => {
      let shares = f.base.dilutedShares;
      const years = [1, 2].map(i => {
        const y = blankYear(baseYear + i);
        y.simple = { netMargin: round(f.ttm.netMargin, 3), shareChange: round(f.shareChange, 3) };
        shares = finite(shares) && finite(f.shareChange) ? shares * (1 + y.simple.shareChange) : null;
        y.detailed.operatingMargin = round(f.ttm.operatingMargin, 3);
        y.detailed.dilutedWeightedAverageShares = round(shares, 0);
        return y;
      });
      return { years, forwardPer: null, reason: '' };
    };
    return { schema: SCHEMA, valuationMethod: 'forwardPe', epsBasis: 'GAAP', calculationMode: 'simple', perBasis: 'evalNextFy',
      fiscalYear: baseYear + 1, growthModel: null,
      base: { fiscalYear: null, revenue: null, dilutedShares: null, guidance: null },
      scenarios: { bear: scenario(), base: scenario(), bull: scenario() } };
  }

  /** [10% point, 90% point] of actual against predicted revenue, for a model that predicts this growth. */
  function spread(model, growth) {
    const { slow, fast } = EXTRAPOLATION[model], w = Math.min(1, Math.max(0, (growth - SLOW) / (FAST - SLOW)));
    return [0, 1].map(i => slow[i] + (fast[i] - slow[i]) * w);
  }

  /** Settings with every scenario's growth set from one extrapolation model (A, B, E or F). */
  function applyGrowth(fin, settings, model) {
    const next = clone(settings), f = facts(fin, settings), growth = f.ext.models?.[model]?.growth;
    next.growthModel = EXTRAPOLATION[model] && finite(growth) ? model : null;
    if (!next.growthModel) return next;
    const [low, high] = spread(model, growth), range = { bear: low, base: 1, bull: high, superBull: high };
    for (const key of Object.keys(next.scenarios)) {
      let g = (1 + growth) * range[key] - 1;
      for (const fy of yearsNeeded(f.base.fiscalYear, settings)) {
        const years = next.scenarios[key].years;
        if (!years.some(y => y.fiscalYear === fy)) years.push(blankYear(fy));
        years.find(y => y.fiscalYear === fy).revenueGrowth = round(g, 3);
        g *= DECAY;
      }
    }
    return next;
  }

  /**
   * Common stress test for comparing stocks: today's PER on next year's EPS, compressed, with lower
   * earnings at the same time. It starts from the market price, so it is never a valuation.
   */
  function stressTest(start, eps, price) {
    const pers = STRESS.compression.map(c => V.compressedPer(start, c));
    if (!pers[0].value || !(eps > 0)) return { reason: pers[0].reason ?? 'EPSが計算できない', rows: [] };
    return { start: start.value, eps, reason: null, rows: V.epsPerMatrix(STRESS.epsCut.map(c => eps * (1 - c)), pers.map(p => p.value), price) };
  }

  /** Everything the screen shows. price may be null. */
  function compute(fin, settings, price = null) {
    const f = facts(fin, settings), mode = settings.calculationMode, need = yearsNeeded(f.base.fiscalYear, settings);
    const plan = key => ({ mode, epsBasis: settings.epsBasis,
      years: need.map(fy => settings.scenarios[key].years.find(y => y.fiscalYear === fy) ?? blankYear(fy)) });
    const projected = {};
    for (const key of KEYS) if (settings.scenarios[key]) projected[key] = V.project(f.base, plan(key));
    const nextYear = projected.base?.find(y => y.fiscalYear === f.base.fiscalYear + 1);
    const nowNextFy = V.per(price, nextYear?.eps, 'nowNextFy', settings.epsBasis);

    // Upside per year, so that different evaluation dates can be compared. Not annualised below one year.
    const yearEnd = fin.annual?.at(-1)?.end.slice(5);
    const ahead = yearEnd ? (Date.parse(`${settings.fiscalYear}-${yearEnd}`) - Date.parse(fin.quote?.asOf ?? fin.source.retrievedAt)) / 864e5 / 365.25 : null;

    const scenarios = {};
    for (const key of Object.keys(projected)) {
      const s = settings.scenarios[key], years = projected[key];
      const per = finite(s.forwardPer)
        ? V.ownPer(s.forwardPer, { basis: settings.perBasis, accounting: settings.epsBasis, rationale: s.reason })
        : { value: null, reason: 'PERが未入力' };
      const epsYear = settings.fiscalYear + (settings.perBasis === 'evalNextFy' ? 1 : 0);
      const input = plan(key).years.find(y => y.fiscalYear === epsYear), row = years.find(y => y.fiscalYear === epsYear);
      const outstanding = plan(key).years.find(y => y.fiscalYear === settings.fiscalYear)?.detailed?.projectedOutstandingShares;
      const result = V.scenarioPrice(years, { evalFiscalYear: settings.fiscalYear, per, price, valuationMethod: settings.valuationMethod,
        projectedOutstandingShares: mode === 'detailed' ? outstanding : null });
      const reverse = { plan: { mode, shares: row?.shares, [mode]: input?.[mode] }, baseRevenue: f.base.revenue,
        years: epsYear - f.base.fiscalYear, plannedRevenue: row?.revenue, plannedEps: row?.eps };
      scenarios[key] = { years, per, result, reverse, epsYear, row,
        margin: mode === 'simple' ? input?.simple.netMargin : input?.detailed.operatingMargin,
        perYear: finite(result.upside) && ahead >= 1 ? (1 + result.upside) ** (1 / ahead) - 1 : null,
        plannedGrowth: row?.revenue > 0 && reverse.years > 0 ? (row.revenue / f.base.revenue) ** (1 / reverse.years) - 1 : null,
        required: V.requiredFor({ ...reverse, targetPrice: price, per: per.value }) };
    }
    // A Bear case that only slows revenue understates the downside.
    const { bear, base } = scenarios;
    const soft = !bear.result.price || !base.result.price ? [] : [['売上成長率', bear.plannedGrowth, base.plannedGrowth],
      ['利益率', bear.margin, base.margin], ['EPS', bear.row.eps, base.row.eps], ['PER', bear.per.value, base.per.value]]
      .filter(([, a, b]) => a >= b).map(([name]) => name);
    if (soft.length) f.warnings.push(`Bearの${soft.join('と')}がBaseより低くありません。下落局面では、売上の鈍化・利益率の低下・PERの低下が同時に起こりえます`);
    if (bear.result.price > base.result.price) f.warnings.push('Bearの理論株価がBaseを上回っています。入力を確認してください');
    const stress = stressTest(nowNextFy, projected.base.find(y => y.fiscalYear === settings.fiscalYear + 1)?.eps, price);
    return { ...f, price, need, perBasis: settings.perBasis, nowTtm: V.per(price, f.ttm.eps, 'nowTtm', 'GAAP'), nowNextFy, stress, scenarios,
      tax: V.taxSensitivity(f.base, plan('base'), [0.15, 0.21, 0.25]) };
  }

  // ── Analyst consensus: kept apart from the settings, so it is never saved ──

  /** The provider's annual figures by this company's fiscal year; a date that is not its year end is dropped. */
  function providerEstimates(fin, data, ownBasis = null) {
    const anchor = fin.annual?.at(-1)?.end;
    return !anchor ? [] : data.years.flatMap(y => {
      const years = (Date.parse(y.date) - Date.parse(anchor)) / 864e5 / 365.25, k = Math.round(years);
      return Math.abs(years - k) * 365.25 > 20 ? [] : [{ fiscalYear: Number(anchor.slice(0, 4)) + k, epsBasis: ownBasis ?? data.basis.basis,
        revenue: y.revenue, eps: y.eps, source: data.provider, retrievedAt: data.retrievedAt.slice(0, 10) }];
    });
  }

  /**
   * Estimates the owner typed or pasted: [{ ticker, fiscalYear, epsBasis, revenueM, eps, source, retrievedAt }].
   * One bad row refuses the whole list; a missing figure stays missing.
   */
  function parseEstimates(list, ticker, today) {
    if (!Array.isArray(list) || !list.length || list.length > 20) throw new Error('1〜20件の配列（[ ] で囲む形式）にしてください');
    return list.map((e, i) => {
      const bad = text => { throw new Error(`${i + 1}件目：${text}`); };
      const has = v => v !== null && v !== undefined, date = String(e?.retrievedAt ?? '');
      if (e?.ticker !== ticker) bad(`銘柄コード（ticker）が ${ticker} ではありません`);
      if (!Number.isInteger(e?.fiscalYear) || e.fiscalYear < 2000 || e.fiscalYear > 2100) bad('対象の会計年度がありません');
      if (!has(e.revenueM) && !has(e.eps)) bad('売上かEPSを入力してください');
      if (has(e.revenueM) && !(finite(e.revenueM) && e.revenueM > 0)) bad('売上は正の数で入力してください');
      if (has(e.eps) && !finite(e.eps)) bad('EPSは数値で入力してください');
      if (has(e.eps) && !['GAAP', 'Non-GAAP'].includes(e.epsBasis)) bad('EPSの基準（GAAP／Non-GAAP）がありません');
      if (typeof e.source !== 'string' || !e.source.trim() || e.source.length > 200) bad('出典がありません');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !finite(Date.parse(date)) || date > today) bad('取得日（例：2026-12-01）を確認してください');
      const part = avg => ({ avg: avg ?? null, low: null, high: null, count: null });
      return { fiscalYear: e.fiscalYear, epsBasis: e.epsBasis ?? null, revenue: part(has(e.revenueM) ? e.revenueM * 1e6 : null),
        eps: part(e.eps), source: e.source.trim(), retrievedAt: date };
    });
  }

  /** Own scenarios against each estimate. EPS is compared only when the estimate is on the GAAP basis. */
  function compareEstimates(c, estimates) {
    const own = (key, fy) => (fy === c.base.fiscalYear ? { revenue: c.base.revenue, eps: null } : c.scenarios[key].years.find(y => y.fiscalYear === fy));
    const gap = (a, b) => (finite(a) && b > 0 ? a / b - 1 : null);
    return estimates.filter(e => e.fiscalYear >= c.base.fiscalYear).sort((a, b) => a.fiscalYear - b.fiscalYear).map(e => {
      const before = estimates.find(x => x.source === e.source && x.fiscalYear === e.fiscalYear - 1);
      const scenarios = {};
      for (const key of Object.keys(c.scenarios)) {
        const y = own(key, e.fiscalYear);
        scenarios[key] = { revenue: y?.revenue ?? null, revenueGap: gap(y?.revenue, e.revenue.avg), growth: gap(y?.revenue, own(key, e.fiscalYear - 1)?.revenue),
          eps: y?.eps ?? null, epsGap: e.epsBasis === 'GAAP' ? gap(y?.eps, e.eps.avg) : null };
      }
      return { ...e, growth: gap(e.revenue.avg, before?.revenue.avg), scenarios,
        per: e.epsBasis === 'GAAP' && e.fiscalYear === c.base.fiscalYear + 1 ? V.per(c.price, e.eps.avg, 'nowNextFy', 'GAAP').value : null };
    });
  }

  /**
   * One history entry: the inputs, the minimum of reported figures needed to recompute them, and the
   * results. The market price, and anything it can be derived from (upside, stress test), is left out
   * until the provider's terms allow storing it.
   */
  function snapshot(fin, settings, reason, engineVersion = V.ENGINE_VERSION) {
    const c = compute(fin, settings), l = c.latest;
    const used = (fin.quarters ?? []).slice(-5);
    const outputs = {};
    for (const [key, s] of Object.entries(c.scenarios)) {
      outputs[key] = { epsFiscalYear: s.epsYear, per: s.per.value, eps: s.row?.eps ?? null, theoreticalPrice: s.result.price,
        years: s.years.map(y => ({ fiscalYear: y.fiscalYear, revenue: y.revenue, netIncome: y.netIncome, shares: y.shares, eps: y.eps })) };
    }
    return clone({ schema: SCHEMA, engineVersion, extractorVersion: fin.extractorVersion ?? 'unversioned', reason,
      source: { provider: 'SEC EDGAR', accn: [...new Set(used.flatMap(q => (q.provenance?.from ?? []).map(p => p.accn)).filter(Boolean))],
        periodStart: used[0]?.start ?? null, periodEnd: l?.end ?? null, filed: l?.filed ?? null, retrievedAt: fin.source?.retrievedAt ?? null },
      base: { ...c.base, ttm: c.ttm }, inputs: settings, outputs });
  }

  const api = { SCHEMA, EXTRAPOLATION, spread, DECAY, STRESS, facts, yearsNeeded, blankYear, defaults, applyGrowth, compute, providerEstimates, parseEstimates, compareEstimates, snapshot, clone };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PMValuationModel = api;
})(globalThis);
