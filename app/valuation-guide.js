'use strict';
// 理論株価分析の手順ガイド：今どこまで入力したかと、次に入力する欄を決める純粋関数。
// Only points at the next field; never fills a value in, and never saves.
((root) => {
  const finite = v => typeof v === 'number' && Number.isFinite(v);
  const KEYS = ['bear', 'base', 'bull', 'superBull'];

  /**
   * The steps and the one to do next.
   * `view` is null before a ticker is analysed, else
   * { settings, compute (M.compute result), need (fiscal years to fill), growthChoice (a starting point can be chosen),
   *   dirty, saved (history entries), canSave, memo (the note typed for saving) }.
   * A step's `target` is a CSS selector of the field to go to.
   */
  function steps(view) {
    const out = [
      { key: 'ticker', label: '銘柄を分析', hint: '銘柄コードを入れて「分析する」を押します', target: '#pmv-ticker' },
      { key: 'growth', label: '売上成長率', hint: '', target: null },
      { key: 'per', label: 'PERと根拠', hint: '', target: null },
      { key: 'result', label: '理論株価', hint: '', target: '#pmv-summary' },
      { key: 'save', label: '保存', hint: '', target: null }
    ];
    if (!view) {                                                    // nothing to go to before the analysis
      for (const x of out.slice(1)) x.target = null;
      return finish(out, [false, false, false, false, false]);
    }
    const set = view.settings, keys = KEYS.filter(k => set.scenarios[k]);
    const years = k => view.need.map(fy => set.scenarios[k].years.findIndex(y => y.fiscalYear === fy));

    // Revenue growth for every year needed, in every scenario.
    const blank = keys.flatMap(k => years(k).map(i => ({ k, i })))
      .find(({ k, i }) => i < 0 || !finite(set.scenarios[k].years[i].revenueGrowth));
    const growth = out[1];
    growth.hint = view.growthChoice ? '「売上成長率の出発点」を選ぶと、全シナリオの成長率が入ります（各年に直接入力しても構いません）'
      : '各シナリオ・各年度の「売上成長率 %」を入力します';
    const choose = '[data-path="growthModel"]';
    growth.target = !blank ? (view.growthChoice ? choose : '#pmv-scenarios')
      : view.growthChoice && !set.growthModel ? choose
        : blank.i < 0 ? '#pmv-scenarios' : `[data-path="scenarios.${blank.k}.years.${blank.i}.revenueGrowth"]`;

    // The owner's multiple and the reason for it, in every scenario.
    const per = out[2], missing = keys.map(k => [k, set.scenarios[k]])
      .find(([, x]) => !(finite(x.forwardPer) && x.forwardPer > 0) || !String(x.reason ?? '').trim());
    per.hint = 'Bear・Base・BullのそれぞれにPER（倍）と、その根拠を入力します';
    per.target = !missing ? `[data-path="scenarios.base.forwardPer"]`
      : !(finite(missing[1].forwardPer) && missing[1].forwardPer > 0) ? `[data-path="scenarios.${missing[0]}.forwardPer"]`
        : `[data-path="scenarios.${missing[0]}.reason"]`;

    // Every scenario has a price.
    const result = out[3], failed = keys.map(k => view.compute.scenarios[k]).find(x => !(x?.result.price > 0));
    result.hint = failed ? `まだ計算できません：${failed?.result.reason ?? '入力が足りません'}` : '上のカードにBear・Base・Bullの理論株価が出ています';

    const save = out[4];
    save.hint = !view.canSave ? 'ログインすると保存して履歴に残せます' : '分析の根拠・メモを書いて「保存して履歴に残す」を押します';
    save.target = !view.canSave ? null : String(view.memo ?? '').trim() ? '#pmv-store' : '#pmv-reason';
    return finish(out, [true, !blank, !missing, !failed, view.saved > 0 && !view.dirty]);
  }

  /** The next step is the first not done; once all are done there is none. */
  function finish(out, done) {
    const list = out.map((x, i) => ({ ...x, done: done[i] }));
    const next = list.findIndex(x => !x.done);
    return { steps: list.map((x, i) => ({ ...x, current: i === next })), next: next < 0 ? null : next };
  }

  const api = { steps };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PMValuationGuide = api;
})(globalThis);
