'use strict';
// V6（研究）：DCFとReverse DCF。フリーキャッシュフロー（営業CF − 設備投資）の2段階モデルの純粋関数。
// Reference figures only: nothing here is saved, and nothing is filled in when a figure is missing.
((root) => {
  const finite = v => typeof v === 'number' && Number.isFinite(v);
  const LOW = -0.5, HIGH = 2;                      // the range searched for the growth a price implies

  /** What the latest filings give: TTM revenue and FCF, cash and long-term debt. Missing stays null. */
  function start(fin, shares) {
    const q = fin.quarters?.at(-1) ?? null, b = fin.balance ?? {};
    const revenue = q?.revenueTtm > 0 ? q.revenueTtm : null, fcf = finite(q?.fcfTtm) ? q.fcfTtm : null;
    return { asOf: q?.end ?? null, revenue, fcf, fcfMargin: revenue && fcf !== null ? fcf / revenue : null,
      cash: finite(b.cash?.val) ? b.cash.val : null, cashAsOf: b.cash?.end ?? null,
      debt: finite(b.longTermDebt?.val) ? b.longTermDebt.val : null, debtAsOf: b.longTermDebt?.end ?? null,
      shares: shares > 0 ? shares : null };
  }

  /** Why the inputs cannot give a value, or null. */
  function problem(p) {
    if (!(p.revenue > 0)) return '直近12か月の売上がない';
    if (!(p.shares > 0)) return '希薄化後株数がない';
    if (!finite(p.fcfMargin)) return '直近12か月のFCFがない（営業CFか設備投資が開示されていない、または銀行型の企業）';
    if (!finite(p.margin)) return '目標のFCFマージンが未入力';
    if (!finite(p.discount) || !finite(p.terminal)) return '割引率と永久成長率を入力してください';
    if (!(p.discount - p.terminal >= 0.02)) return '割引率は永久成長率より2ポイント以上高くしてください';
    if (!(Number.isInteger(p.years) && p.years >= 1 && p.years <= 30)) return '予測年数は1〜30年';
    if (!finite(p.cash)) return 'SECデータに現金がありません。「現金」に手入力してください';
    if (!finite(p.debt)) return 'SECデータに長期借入金がありません。借入がなければ「長期借入金」に0を入力してください';
    return null;
  }

  /**
   * Value per share. Revenue grows `growth` a year for `years`; the FCF margin moves in a straight line
   * from today's to `margin`; after that FCF grows at `terminal` for ever. Year-end discounting.
   */
  function value(p) {
    const why = problem(p) ?? (finite(p.growth) ? null : '売上成長率が未入力');
    if (why) return { reason: why, price: null };
    let pv = 0, revenue = p.revenue, fcf = 0;
    const rows = [];
    for (let t = 1; t <= p.years; t++) {
      revenue *= 1 + p.growth;
      const margin = p.fcfMargin + (p.margin - p.fcfMargin) * t / p.years;
      fcf = revenue * margin;
      const present = fcf / (1 + p.discount) ** t;
      pv += present;
      rows.push({ year: t, revenue, margin, fcf, present });
    }
    const terminal = fcf * (1 + p.terminal) / (p.discount - p.terminal), terminalPv = terminal / (1 + p.discount) ** p.years;
    const enterprise = pv + terminalPv, equity = enterprise + p.cash - p.debt;
    return { reason: null, rows, explicitPv: pv, terminal, terminalPv, enterprise, equity, price: equity / p.shares,
      terminalShare: enterprise > 0 ? terminalPv / enterprise : null };
  }

  /** The revenue growth a year that today's price implies, by bisection. `below`/`above` when outside the range searched. */
  function implied(p, price) {
    const why = problem(p) ?? (price > 0 ? null : '株価がない');
    if (why) return { reason: why, growth: null };
    const at = g => value({ ...p, growth: g }).price;
    if (p.margin <= 0) return { reason: '目標のFCFマージンが0以下では、成長するほど価値が下がるため逆算できません', growth: null };
    // With losses in the early years, value need not rise with growth; then there is no single answer.
    const grid = Array.from({ length: 51 }, (_, i) => at(LOW + (HIGH - LOW) * i / 50));
    if (grid.some((v, i) => i > 0 && v < grid[i - 1])) return { reason: '成長率が一つに決まりません（初期のFCFが赤字で、成長するほど価値が下がる範囲がある）', growth: null };
    if (at(LOW) > price) return { reason: null, growth: null, below: LOW };
    if (at(HIGH) < price) return { reason: null, growth: null, above: HIGH };
    let lo = LOW, hi = HIGH;
    for (let i = 0; i < 100 && hi - lo > 1e-9; i++) { const mid = (lo + hi) / 2; if (at(mid) < price) lo = mid; else hi = mid; }
    return { reason: null, growth: (lo + hi) / 2 };
  }

  /** Implied growth for each number of years and discount rate. */
  function impliedTable(p, price, years = [5, 10, 15], discounts = [p.discount - 0.02, p.discount, p.discount + 0.02]) {
    return years.map(n => ({ years: n, cells: discounts.map(r => ({ discount: r, ...implied({ ...p, years: n, discount: r }, price) })) }));
  }

  /** Value per share for each discount rate and perpetual growth. */
  function valueTable(p, discounts = [p.discount - 0.02, p.discount, p.discount + 0.02], terminals = [p.terminal - 0.01, p.terminal, p.terminal + 0.01]) {
    return discounts.map(r => ({ discount: r, cells: terminals.map(g => ({ terminal: g, ...value({ ...p, discount: r, terminal: g }) })) }));
  }

  const api = { start, problem, value, implied, impliedTable, valueTable, LOW, HIGH };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PMValuationDcf = api;
})(globalThis);
