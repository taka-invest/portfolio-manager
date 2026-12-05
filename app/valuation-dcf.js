'use strict';
// V6（研究）：DCFとReverse DCF。フリーキャッシュフロー（営業CF − 設備投資）の2段階モデルの純粋関数。
// Reference figures only: nothing here is saved, and nothing is filled in when a figure is missing.
((root) => {
  const finite = v => typeof v === 'number' && Number.isFinite(v);
  const LOW = -0.5, HIGH = 2;                      // the range searched for the growth a price implies

  /**
   * What the latest filings give: TTM revenue, FCF and stock-based pay, and the balance sheet of the date of
   * the cash figure. A balance-sheet item filed for another date is old and is not used. Missing stays null.
   */
  function start(fin, dilutedShares) {
    const q = fin.quarters?.at(-1) ?? null, b = fin.balance ?? {}, date = b.cash?.end ?? null;
    const revenue = q?.revenueTtm > 0 ? q.revenueTtm : null, fcf = finite(q?.fcfTtm) ? q.fcfTtm : null;
    const sbc = finite(q?.shareBasedCompTtm) ? q.shareBasedCompTtm : null;
    const item = (name, x) => ({ name, val: finite(x?.val) ? x.val : null, end: x?.end ?? null, used: Boolean(date) && x?.end === date && finite(x?.val) });
    const total = list => list.reduce((a, x) => a + (x.used ? x.val : 0), 0);
    const cash = [item('現金・現金同等物', b.cash), item('短期の有価証券', b.shortTermInvestments)];
    const whole = b.longTermDebt?.tag === 'LongTermDebt';             // already includes the part due within a year
    const debt = [item(whole ? '長期借入金（1年以内返済分を含む）' : '長期借入金（固定負債）', b.longTermDebt),
      ...(whole ? [] : [item('1年以内に返す長期借入金', b.longTermDebtCurrent)]), item('短期借入金・コマーシャルペーパー', b.shortTermBorrowings)];
    const out = fin.sharesOutstanding;
    return { asOf: q?.end ?? null, revenue, fcf, fcfMargin: revenue && fcf !== null ? fcf / revenue : null,
      sbc, sbcMargin: revenue && sbc !== null ? sbc / revenue : null, balanceDate: date,
      cashItems: cash, cash: cash[0].used ? total(cash) : null, debtItems: debt, debt: debt[0].used ? total(debt) : null,
      shares: { diluted: dilutedShares > 0 ? dilutedShares : null, dilutedAsOf: q?.end ?? null,
        outstanding: out?.val > 0 ? out.val : null, outstandingAsOf: out?.end ?? null } };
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
    if (!(finite(p.cash) && p.cash >= 0)) return '最新の決算書の現金を確認できません。「現金」に手入力してください';
    if (!(finite(p.debt) && p.debt >= 0)) return '最新の決算書の長期借入金を確認できません。借入がなければ「借入金」に0を入力してください';
    return null;
  }

  /**
   * Value per share. Revenue grows `growth` a year for `years`; the FCF margin moves in a straight line
   * from today's to `margin`; after that FCF grows at `terminal` for ever. Year-end discounting.
   */
  function value(p) {
    const why = problem(p) ?? (!finite(p.growth) ? '売上成長率が未入力' : p.growth <= -1 ? '売上成長率は−100%より大きくしてください' : null);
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
    const enterprise = pv + terminalPv, equity = enterprise + p.cash - p.debt, price = equity / p.shares;
    if (!finite(price)) return { reason: '計算結果が数値になりません。入力を確認してください', price: null };
    const out = { rows, explicitPv: pv, terminal, terminalPv, enterprise, equity, terminalShare: enterprise > 0 ? terminalPv / enterprise : null,
      revenueMultiple: revenue / p.revenue, finalRevenue: revenue, finalFcf: fcf, debtShare: enterprise > 0 ? p.debt / enterprise : null };
    // A negative value per share is not shown as a price.
    return equity > 0 ? { reason: null, price, ...out } : { reason: '株主価値がマイナス（企業価値が借入金を下回る）', price: null, ...out };
  }

  /** The revenue growth a year that today's price implies, by bisection. `below`/`above` when outside the range searched. */
  function implied(p, price) {
    const why = problem(p) ?? (price > 0 ? null : '株価がない');
    if (why) return { reason: why, growth: null };
    const at = g => { const v = value({ ...p, growth: g }); return v.rows ? v.equity / p.shares : NaN; };    // negative values count while searching
    if (p.margin <= 0) return { reason: '目標のFCFマージンが0以下では、成長するほど価値が下がるため逆算できません', growth: null };
    // With losses in the early years, value need not rise with growth; then there is no single answer.
    const grid = Array.from({ length: 51 }, (_, i) => at(LOW + (HIGH - LOW) * i / 50));
    if (grid.some((v, i) => !finite(v) || (i > 0 && v < grid[i - 1]))) return { reason: '成長率と価値の関係が一方向でないため、安全に逆算できません（初期のFCFが赤字など）', growth: null };
    if (at(LOW) > price) return { reason: null, growth: null, below: LOW };
    if (at(HIGH) < price) return { reason: null, growth: null, above: HIGH };
    let lo = LOW, hi = HIGH;
    for (let i = 0; i < 100 && hi - lo > 1e-9; i++) { const mid = (lo + hi) / 2; if (at(mid) < price) lo = mid; else hi = mid; }
    const g = (lo + hi) / 2;
    if (!(Math.abs(at(g) / price - 1) < 1e-6)) return { reason: '逆算した成長率で株価を再現できません', growth: null };     // checked forwards
    return { reason: null, growth: g };
  }

  /**
   * One average rate for the forecast: the plan's rate for the years it covers, then a straight line down
   * (or up) to the perpetual growth in the last year. A two-year plan is not carried on for ten years.
   * Returns the one constant rate that reaches the same revenue in the last year (the same rate if the plan
   * covers every year), or null. Revenue and FCF in the years between differ from the path, and so does the value.
   */
  function fadeGrowth(planned, planYears, years, terminal) {
    const whole = n => Number.isInteger(n) && n >= 1;
    if (!finite(planned) || planned <= -1 || !whole(planYears) || !whole(years) || !finite(terminal) || terminal <= -1) return null;
    const held = Math.min(planYears, years), rest = years - held;
    let level = (1 + planned) ** held;
    for (let k = 1; k <= rest; k++) level *= 1 + planned + (terminal - planned) * k / rest;
    const g = level ** (1 / years) - 1;
    return finite(level) && level > 0 && finite(g) ? g : null;
  }

  /** Implied growth for each number of years and discount rate. */
  function impliedTable(p, price, years = [5, 10, 15], discounts = [p.discount - 0.02, p.discount, p.discount + 0.02]) {
    return years.map(n => ({ years: n, cells: discounts.map(r => ({ discount: r, ...implied({ ...p, years: n, discount: r }, price) })) }));
  }

  /** Value per share for each discount rate and perpetual growth. */
  function valueTable(p, discounts = [p.discount - 0.02, p.discount, p.discount + 0.02], terminals = [p.terminal - 0.01, p.terminal, p.terminal + 0.01]) {
    return discounts.map(r => ({ discount: r, cells: terminals.map(g => ({ terminal: g, ...value({ ...p, discount: r, terminal: g }) })) }));
  }

  const api = { start, problem, value, implied, impliedTable, valueTable, fadeGrowth, LOW, HIGH };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PMValuationDcf = api;
})(globalThis);
