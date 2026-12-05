'use strict';
// 理論株価分析：SECの実績と利用者の設定から、画面と履歴に使う値を組み立てる純粋関数。
// The arithmetic lives in research/valuation.js; nothing here touches the portfolio,
// the network or storage. Units: USD, shares, ratios. null means "not available".
((root) => {
  const V = typeof module === 'object' && module.exports ? require('../research/valuation.js') : root.PMValuation;
  const SCHEMA = 1;
  const KEYS = ['bear', 'base', 'bull', 'superBull'];
  // Actual growth against model B in past filings: 10% and 90% points (scripts/valuation-backtest.mjs).
  const EXTRAPOLATION_RANGE = { bear: 0.824, base: 1, bull: 1.148 };
  const DECAY = 0.7;        // provisional: growth kept from one year to the next
  const COMPRESSION = 0.2;  // provisional: common PER compression of the stress test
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
      ext, warnings, latest,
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
   * Starting values: mechanical extrapolation of reported figures, never a forecast.
   * What the filings do not give (tax rate, non-operating items, own PER) stays empty.
   */
  function defaults(fin) {
    const f = facts(fin), growth = f.ext.models?.B?.growth ?? null;
    const baseYear = f.base.fiscalYear ?? Number((f.latest?.end ?? fin.source.retrievedAt).slice(0, 4));
    const scenario = key => {
      let g = finite(growth) ? (1 + growth) * EXTRAPOLATION_RANGE[key] - 1 : null, shares = f.base.dilutedShares;
      const years = [1, 2].map(i => {
        const y = blankYear(baseYear + i);
        y.revenueGrowth = round(g, 3);
        y.simple = { netMargin: round(f.ttm.netMargin, 3), shareChange: round(f.shareChange, 3) };
        shares = finite(shares) && finite(f.shareChange) ? shares * (1 + y.simple.shareChange) : null;
        y.detailed.operatingMargin = round(f.ttm.operatingMargin, 3);
        y.detailed.dilutedWeightedAverageShares = round(shares, 0);
        g = finite(g) ? g * DECAY : null;
        return y;
      });
      return { years, forwardPer: null, reason: '' };
    };
    return { schema: SCHEMA, valuationMethod: 'forwardPe', epsBasis: 'GAAP', calculationMode: 'simple', perBasis: 'evalNextFy',
      fiscalYear: baseYear + 1, compression: COMPRESSION,
      base: { fiscalYear: null, revenue: null, dilutedShares: null, guidance: null },
      scenarios: { bear: scenario('bear'), base: scenario('base'), bull: scenario('bull') } };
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
    const stress = V.compressedPer(nowNextFy, settings.compression);

    const scenarios = {};
    for (const key of Object.keys(projected)) {
      const s = settings.scenarios[key], years = projected[key];
      const per = finite(s.forwardPer)
        ? V.ownPer(s.forwardPer, { basis: settings.perBasis, accounting: settings.epsBasis, rationale: s.reason })
        : settings.perBasis === 'evalNextFy' ? stress : { value: null, reason: '評価年度のEPS基準では、PERの入力が必要' };
      const epsYear = settings.fiscalYear + (settings.perBasis === 'evalNextFy' ? 1 : 0);
      const input = plan(key).years.find(y => y.fiscalYear === epsYear), row = years.find(y => y.fiscalYear === epsYear);
      const outstanding = plan(key).years.find(y => y.fiscalYear === settings.fiscalYear)?.detailed?.projectedOutstandingShares;
      const result = V.scenarioPrice(years, { evalFiscalYear: settings.fiscalYear, per, price, valuationMethod: settings.valuationMethod,
        projectedOutstandingShares: mode === 'detailed' ? outstanding : null });
      const reverse = { plan: { mode, shares: row?.shares, [mode]: input?.[mode] }, baseRevenue: f.base.revenue,
        years: epsYear - f.base.fiscalYear, plannedRevenue: row?.revenue, plannedEps: row?.eps };
      scenarios[key] = { years, per, result, reverse, epsYear, row,
        plannedGrowth: row?.revenue > 0 && reverse.years > 0 ? (row.revenue / f.base.revenue) ** (1 / reverse.years) - 1 : null,
        required: V.requiredFor({ ...reverse, targetPrice: price, per: per.value }) };
    }
    return { ...f, price, need, nowTtm: V.per(price, f.ttm.eps, 'nowTtm', 'GAAP'), nowNextFy, stress, scenarios,
      tax: V.taxSensitivity(f.base, plan('base'), [0.15, 0.21, 0.25]) };
  }

  /**
   * One history entry: the inputs, the minimum of reported figures needed to recompute them, and the
   * results. The market price, and anything it can be derived from, is left out until the provider's
   * terms allow storing it: a stress-test PER therefore leaves its value and price empty.
   */
  function snapshot(fin, settings, reason, engineVersion = V.ENGINE_VERSION) {
    const c = compute(fin, settings), l = c.latest;
    const used = (fin.quarters ?? []).slice(-5);
    const outputs = {};
    for (const [key, s] of Object.entries(c.scenarios)) {
      const own = s.per.method === 'own';
      outputs[key] = { perMethod: finite(settings.scenarios[key].forwardPer) ? 'own' : 'compression', epsFiscalYear: s.epsYear,
        per: own ? s.per.value : null, eps: s.row?.eps ?? null, theoreticalPrice: own ? s.result.price : null,
        years: s.years.map(y => ({ fiscalYear: y.fiscalYear, revenue: y.revenue, netIncome: y.netIncome, shares: y.shares, eps: y.eps })) };
    }
    return clone({ schema: SCHEMA, engineVersion, extractorVersion: fin.extractorVersion ?? 'unversioned', reason,
      source: { provider: 'SEC EDGAR', accn: [...new Set(used.flatMap(q => (q.provenance?.from ?? []).map(p => p.accn)).filter(Boolean))],
        periodStart: used[0]?.start ?? null, periodEnd: l?.end ?? null, filed: l?.filed ?? null, retrievedAt: fin.source?.retrievedAt ?? null },
      base: { ...c.base, ttm: c.ttm }, inputs: settings, outputs });
  }

  const api = { SCHEMA, KEYS, EXTRAPOLATION_RANGE, DECAY, facts, yearsNeeded, blankYear, defaults, compute, snapshot, clone };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PMValuationModel = api;
})(globalThis);
