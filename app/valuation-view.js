'use strict';
// 理論株価分析の画面。計算は research/valuation.js と app/valuation-model.js。
// Typing recalculates on this page without any request; only "分析する" and "保存" talk to a server.
((root) => {
  const M = root.PMValuationModel, V = root.PMValuation, R = root.PMValuationReview, P = root.PMValuationPortfolio, F = root.PMValuationDcf, G = root.PMValuationGuide;
  const $ = id => document.getElementById(id);
  const esc = v => root.PMApi.esc(v);
  const fin = v => typeof v === 'number' && Number.isFinite(v);
  const NAMES = { bear: 'Bear（弱気）', base: 'Base（基準）', bull: 'Bull（強気）', superBull: 'Super Bull' };
  const SOURCES = { actual: '実績', guidance: '会社予想', consensus: '市場予想', own: '独自予想', model: '機械的外挿' };
  const tag = s => `<span class="pmv-src" data-src="${s}">${SOURCES[s]}</span>`;
  const pct = (v, d = 1) => (fin(v) ? (v > 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—');
  const plain = v => (fin(v) ? (v * 100).toFixed(1) + '%' : '—');
  const usd = v => (fin(v) ? (v < 0 ? '−' : '') + '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—');
  const big = v => (fin(v) ? (v < 0 ? '−' : '') + '$' + (Math.abs(v) >= 1e9 ? (Math.abs(v) / 1e9).toFixed(2) + 'B' : (Math.abs(v) / 1e6).toFixed(0) + 'M') : '—');
  const times = v => (fin(v) ? v.toFixed(1) + '倍' : '—');
  const cls = v => (fin(v) ? (v >= 0 ? 'pmv-up' : 'pmv-down') : '');
  const time = iso => new Date(iso).toLocaleString('ja-JP', { dateStyle: 'medium', timeStyle: 'short' });
  const table = (label, head, rows) => `<div class="pm-wrap" tabindex="0" role="region" aria-label="${esc(label)}"><table class="pos-table">
    <thead><tr>${head.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
  const row = cells => `<tr><th scope="row">${cells[0]}</th>${cells.slice(1).map(c => `<td>${c}</td>`).join('')}</tr>`;
  const card = (title, body, isOpen = false) => `<details class="pm-card pmv-section"${isOpen ? ' open' : ''}><summary>${title}</summary><div>${body}</div></details>`;

  // revision null = the saved settings could not be read, so saving is off.
  let s = null, request = 0;
  const price = () => s.ownPrice ?? s.data.quote?.price ?? null;

  function status(text, warn = false) {
    $('pmv-status').textContent = text;
    $('pmv-status').dataset.warn = String(warn);
    $('pmv-status').hidden = !text;
  }

  async function open(event) {
    event.preventDefault();
    const ticker = $('pmv-ticker').value.trim().toUpperCase();
    if (!root.PMApi.TICKER.test(ticker)) return status('銘柄コードの形式を確認してください（例：PLTR）。', true);
    if (s?.dirty && !root.confirm(s.ticker + ' の未保存の変更を破棄して、読み込みますか？')) return undefined;
    const mine = ++request;
    s = null;
    renderGuide();
    $('pmv-ticker').value = ticker;
    $('pmv-body').hidden = true;
    status(ticker + ' の決算データを取得しています…');
    const [out, saved] = await Promise.all([
      root.PMApi.call(`/api/financials?ticker=${encodeURIComponent(ticker)}&view=valuation`, { kind: '理論株価分析' }), loadSaved(ticker)]);
    if (mine !== request) return undefined;                       // a newer request replaced this one
    if (out.error) return status('取得失敗：' + out.error, true);
    if (!out.data.latest) return status('取得失敗：SECに四半期の売上データがありません。', true);
    s = { ticker, data: out.data, settings: saved.payload ?? M.defaults(out.data), revision: saved.revision,
      history: saved.history, saveError: saved.error, ownPrice: null, target: null, range: {}, restored: null, dirty: false,
      market: null, marketBasis: null, marketProof: '', marketError: '', typed: [], against: null,               // consensus: this screen only, never saved
      dcf: { discount: 0.1, terminal: 0.03, years: 10, margin: null, growth: null, growthOwn: false, plan: null, sbc: 'deduct', shares: 'diluted', cashOwn: null, debtOwn: null, sharesOwn: null } };                           // DCF: this screen only, never saved
    status('');
    $('pmv-body').hidden = false;
    renderInputs();
    renderConsensus();
    renderDcf();
    renderResults();
    renderSave();
    return undefined;
  }

  async function loadSaved(ticker) {
    const none = { payload: null, revision: null, history: [] };
    if (!root.PMCloud && root.PMCloudReady) await Promise.race([root.PMCloudReady, new Promise(r => setTimeout(r, 5000))]);
    if (!root.PMCloud?.loadValuation) return { ...none, error: 'ログインすると保存できます。' };
    try {
      const doc = await root.PMCloud.loadValuation(ticker);
      if (doc.payload && doc.payload.schema !== M.SCHEMA) return { ...none, error: '新しい版で保存された設定です。ページを再読み込みしてください。' };
      return doc;
    } catch {
      return { ...none, error: '保存済みの設定を読み込めませんでした。上書きを防ぐため、今は保存できません。' };
    }
  }

  // ── Results ─────────────────────────────────────────────────────────────

  function renderResults() {
    const c = M.compute(s.data, s.settings, price());
    renderGuide(c);
    renderSummary(c);
    renderComparison(c);
    renderDcfOut(c);
    if (!c.base.revenue) { $('pmv-detail').innerHTML = ''; return; }       // nothing to calculate from yet
    const opened = Object.fromEntries([...$('pmv-detail').querySelectorAll('details')].map(d => [d.firstElementChild.textContent, d.open]));
    $('pmv-detail').innerHTML = review(c) + reverse(c) + matrix(c) + stress(c) + perList(c) + models(c) + taxes(c);
    $('pmv-detail').querySelectorAll('details').forEach(d => { d.open = opened[d.firstElementChild.textContent] ?? d.open; });
  }

  function renderSummary(c) {
    const p = price(), q = s.data.quote;
    const cards = Object.entries(c.scenarios).map(([key, x]) => `<div class="pmv-card" data-scenario="${key}">
      <small>${NAMES[key]}・${s.settings.fiscalYear}年度末</small>
      <strong>${usd(x.result.price)}</strong>
      ${x.result.reason ? `<span>${esc(x.result.reason)}</span>` : `
        <span class="${cls(x.result.upside)}">上昇余地 ${fin(x.result.upside) ? pct(x.result.upside) : '—（株価未取得）'}${fin(x.perYear) ? `（年率 ${pct(x.perYear)}）` : ''}</span>
        <span>× PER ${times(x.per.value)}</span>
        ${fin(x.result.marketCap) ? `<span>理論時価総額 ${big(x.result.marketCap)}</span>` : ''}`}
      <span>${x.epsYear}年度EPS ${usd(x.row?.eps)}</span>
      <span>現在株価に必要なPER <b>${times(x.required.requiredPer)}</b></span>
      ${fin(x.required.growth) ? `<span>現在株価に必要な売上成長率 <b>年平均 ${pct(x.required.growth)}</b></span>` : ''}
      <span>入力した売上成長率 ${fin(x.plannedGrowth) ? '年平均 ' + pct(x.plannedGrowth) : '—'}</span></div>`).join('');
    const notes = [...c.warnings], b = c.scenarios.base;
    if (!c.base.revenue) notes.unshift('基準の会計年度と売上を確認できません。「基準の値」に手入力すると計算できます。');
    else if (!fin(b.row?.eps) || !b.per.value) notes.unshift('理論株価を出すには、①売上成長率を選ぶか入力し、②評価時点のPERと根拠を入力してください。');
    if (s.restored) notes.unshift(`${time(s.restored)}の前提を、最新の決算と株価で計算し直しています。当時の結果は、下の分析履歴にあります。`);
    if (s.history.length && s.history[0].source.periodEnd < c.latest.end)
      notes.unshift(`再評価が必要：前回の保存後に新しい決算（${c.latest.end}）が出ています。「決算後の再評価」で差を確認し、前提を見直して保存してください。`);
    const typical = b.per.value ? null : V.requiredFor({ ...b.reverse, targetPrice: p, per: PERS[2] }).growth;
    $('pmv-summary').innerHTML = `<div class="pmv-cards">
      <div class="pmv-card"><small>${esc(s.ticker)}・現在株価</small><strong id="pmv-price">${p === null ? '取得失敗' : usd(p)}</strong>
        <span>${s.ownPrice ? '手入力' : q ? esc(q.source) + '<br>' + time(q.asOf) : '「基準の値」で株価を手入力できます'}</span>
        <span>${esc(s.data.name)}</span>
        ${fin(typical) ? `<span>PER ${PERS[2]}倍なら、この株価に必要な売上成長率は <b>年平均 ${pct(typical)}</b></span>` : ''}</div>${cards}</div>
      ${c.base.fiscalYear ? `<p class="pm-muted pm-small">売上成長率は${c.base.fiscalYear}年度からの年平均。上昇余地に配当・税・為替は含みません。</p>` : ''}
      ${notes.length ? `<ul class="pm-callout pm-small pmv-notes" data-warn="true">${notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}`;
  }

  // ── Review after new results ────────────────────────────────────────────

  function review(c) {
    const title = '決算後の再評価';
    if (!s.history.length) return card(title, '<p class="pm-muted pm-small">保存した分析がまだありません。保存すると、次の決算のあとに、前回との差と理由をここに表示します。</p>');
    const i = s.against ?? R.pick(s.history, c.latest.end), h = s.history[i], r = R.review(s.data, c, h);
    const show = { rate: plain, usd, shares: v => (fin(v) ? (v / 1e6).toFixed(1) + '百万株' : '—') };
    const moved = x => (!fin(x.before) || !fin(x.now) ? '—' : x.unit === 'rate' ? `${x.now > x.before ? '+' : ''}${((x.now - x.before) * 100).toFixed(1)}ポイント`
      : x.before > 0 ? pct(x.now / x.before - 1) : '—');
    const keys = Object.keys(c.scenarios), signed = v => (!fin(v) ? '—' : Math.abs(v) < 0.005 ? usd(0) : `<span class="${cls(v)}">${v > 0 ? '+' : ''}${usd(v)}</span>`);
    const PARTS = { base: '今年度の売上（実績と見込み）', growth: 'その先の売上成長率', margin: '純利益率', shares: '株数', per: 'PER', year: '評価する年度' };
    const why = [...new Set(keys.map(k => r.scenarios[k].reason).filter(Boolean))];
    const past = R.years(s.data, c, s.history);
    return card(title, `<label class="pm-small">比べる分析 <select id="pmv-against">${s.history.map((x, n) =>
    `<option value="${n}"${n === i ? ' selected' : ''}>${time(x.createdAt)}（決算 ${esc(x.source.periodEnd)}）</option>`).join('')}</select></label>
      ${r.isNew ? '' : '<p class="pm-muted pm-small">この分析のあとに新しい決算は出ていません。差は、前提の変更によるものです。</p>'}
      ${r.isNew ? '<h4>決算の変化</h4>' + table('決算の変化', ['項目', '前回', '最新', '変化'], r.results.map(x => row([x.name, show[x.unit](x.before), show[x.unit](x.now), moved(x)])))
    + '<p class="pm-muted pm-small">※ 前回の値も、最新のSECデータから計算しています。ほかは保存した当時の値です。</p>' : ''}
      ${r.quarters.length ? '<h4>前回の売上見込みと実績</h4>' + table('前回の売上見込みと実績', ['四半期', '前回の見込み', '実績', '差'],
    r.quarters.map(q => row([esc(q.end), `${big(q.forecast)} ${tag(q.source)}`, `${big(q.actual)} ${tag('actual')}`, pct(q.error)]))) : ''}
      <h4>理論株価が変わった理由</h4>
      ${why.length ? `<p class="pm-muted pm-small">分解できないシナリオがあります：${esc(why.join('、'))}</p>` : ''}
      ${table('理論株価が変わった理由', ['', ...keys.map(k => NAMES[k])], [
    row(['前回の理論株価', ...keys.map(k => usd(r.scenarios[k].before))]),
    ...Object.entries(PARTS).map(([p, name]) => row([name, ...keys.map(k => signed(r.scenarios[k].parts?.[p]))])),
    row(['<b>現在の理論株価</b>', ...keys.map(k => `<b>${usd(r.scenarios[k].after)}</b>`)])])}
      <p class="pm-muted pm-small">各行を足すと、前回と現在の差に一致します。前提を変えると、その分も入ります。市場予想は保存しないため、変化は「市場予想との比較」の30日・90日前からの差で見てください。</p>
      <h4>年度予想の答え合わせ</h4>
      ${past.length ? table('年度予想の答え合わせ', ['分析日・年度', 'Bear', 'Base', 'Bull', '実績', 'Baseとの差'], past.map(y =>
    row([`${time(y.createdAt)}<br>${y.fiscalYear}年度`, ...['bear', 'base', 'bull'].map(k => `${big(y.forecast[k].revenue)}<br><small>EPS ${usd(y.forecast[k].eps)}</small>`),
      `${big(y.revenue)} ${tag('actual')}<br><small>EPS ${usd(y.eps)}</small>`, pct(y.error)]))) : '<p class="pm-muted pm-small">年度の決算が出た予想は、まだありません。</p>'}`,
    r.isNew);
  }

  const around = (v, list, d) => list.map(k => (k === 1 ? v : Number((v * k).toFixed(d))));
  // Wider on the unfavourable side of Base.
  const PER_STEPS = [0.25, 0.5, 0.75, 1, 1.25], EPS_STEPS = [0.5, 0.7, 0.85, 1, 1.15], PERS = [15, 25, 40, 60, 100];
  /** Five equal steps between the limits the user typed, or null. */
  const spread = k => {
    const low = s.range[k + 'Min'], high = s.range[k + 'Max'];
    return low > 0 && high > low ? [0, 1, 2, 3, 4].map(i => Number((low + (high - low) * i / 4).toFixed(2))) : null;
  };

  function matrix(c) {
    const title = '感応度表（EPS×PER）', b = c.scenarios.base, own = b.row?.eps > 0 ? b.row.eps : null, p = price();
    const eps = spread('eps') ?? (own && around(own, EPS_STEPS, 4));
    if (!eps) return card(title, '<p class="pm-muted">BaseのEPSがないため計算できません。EPSの範囲を入力しても表示できます。</p>', true);
    const pers = spread('per') ?? (b.per.value ? around(b.per.value, PER_STEPS, 1) : PERS);
    const rows = V.epsPerMatrix(eps, pers, p).map((r, i) => row([times(pers[i]), ...r.map(x =>
      `<span class="${x.eps === own && x.per === b.per.value ? 'pmv-here' : ''}">${usd(x.price)}<br><small class="${cls(x.upside)}">${pct(x.upside, 0)}</small></span>`)]));
    if (p) rows.push(row(['<b>現在株価になるPER</b>', ...eps.map(e => `<b>${times(p / e)}</b>`)]));
    return card(title, `<p class="pm-muted pm-small">列は${b.epsYear}年度のEPS、行はPER。枠はBaseの入力で、最も妥当な値という意味ではありません。範囲は「前提の入力」で変えられます。</p>`
      + table(title, ['PER', ...eps.map(e => usd(e) + (own ? `<br><small>Base比 ${pct(e / own - 1, 0)}</small>` : ''))], rows), true);
  }

  function stress(c) {
    const title = '共通ストレステスト（銘柄比較用）', t = c.stress;
    if (t.reason) return card(title, `<p class="pm-muted">${esc(t.reason)}</p>`);
    const rows = t.rows.map((r, i) => row([`PER −${M.STRESS.compression[i] * 100}%（${times(r[0].per)}）`, ...r.map(x =>
      `${usd(x.price)}<br><small class="${cls(x.upside)}">${pct(x.upside, 0)}</small>`)]));
    return card(title, `<p class="pm-callout pm-small" data-warn="true">起点は、現在株価÷${c.base.fiscalYear + 1}年度のBaseのEPS＝${times(t.start)}。現在株価から作る値なので、割安かどうかは分かりません。PERが下がらなければ、EPSが伸びた分だけ必ず上がります。銘柄を比べるときは、評価する年度末をそろえてください。</p>`
      + table(title, ['PERの低下', ...M.STRESS.epsCut.map(x => (x ? `${s.settings.fiscalYear + 1}年度EPSがBaseより${x * 100}%低い` : `${s.settings.fiscalYear + 1}年度EPSがBaseどおり`))], rows));
  }

  function reverse(c) {
    const title = '逆算：その株価に必要な業績', b = c.scenarios.base, p = price();
    const targets = [...(p ? [['現在株価を維持', p], ['+20%', p * 1.2], ['+50%', p * 1.5], ['+100%', p * 2]] : []), ...(s.target ? [['任意の株価', s.target]] : [])];
    if (!targets.length) return card(title, '<p class="pm-muted">株価が未取得です。</p>', true);
    const pers = b.per.value ? around(b.per.value, PER_STEPS, 1) : PERS;
    const need = (t, per) => V.requiredFor({ ...b.reverse, targetPrice: t, per });
    const growth = targets.map(([name, t]) => row([`${name}<br><small>${usd(t)}</small>`, ...pers.map(x => pct(need(t, x).growth))]));
    const mid = b.per.value ?? PERS[2], parts = targets.map(([name, t]) => {
      const r = need(t, mid);
      return row([name, usd(r.eps), big(r.netIncome), big(r.revenue), pct(r.growth), plain(r.netMargin), times(r.requiredPer)]);
    });
    const why = need(targets[0][1], mid).reason;
    return card(title, `<p class="pm-callout pm-small">Baseの利益率・株数と、PERの前提に依存する計算です。客観的な適正株価ではありません。</p>
      ${why ? `<p class="pm-callout" data-warn="true">${esc(why)}</p>` : ''}
      <h4>必要な売上成長率（${c.base.fiscalYear}年度から${b.epsYear}年度までの年平均）</h4>${table('PERごとの必要な売上成長率', ['目標の株価', ...pers.map(x => 'PER ' + times(x))], growth)}
      <h4>PER ${times(mid)}のときの内訳（${b.epsYear}年度）</h4>${table('必要な業績の内訳',
        ['目標の株価', '必要EPS', '必要純利益', '必要売上', '必要売上成長率', 'Baseの売上で必要な純利益率', 'BaseのEPSで必要なPER'], parts)}`, true);
  }

  function perList(c) {
    const b = c.scenarios.base.result.equivalentPer, y = s.settings.fiscalYear;
    const line = (k, v, note) => row([V.PER_BASIS[k], times(v), note]);
    return card('PERの一覧（定義ごと）', '<p class="pm-muted pm-small">利益の期間が違うため、互いに比べて割安・割高とは判断できません。</p>' + table('PERの一覧', ['定義', '値', '計算'], [
      line('nowTtm', c.nowTtm.value, c.nowTtm.reason ?? `現在株価÷直近12か月の希薄化後EPS ${usd(c.ttm.eps)} ${tag('actual')}`),
      line('nowNextFy', c.nowNextFy.value, c.nowNextFy.reason ?? `現在株価÷${c.base.fiscalYear + 1}年度のBaseのEPS ${tag('own')}`),
      line('evalNextFy', b?.evalNextFy, `${y}年度末のBaseの株価÷${y + 1}年度のEPS ${tag('own')}`),
      line('evalTtm', b?.evalTtm, `${y}年度末のBaseの株価÷${y}年度のEPS ${tag('own')}`),
      line('ntm', null, `${tag('consensus')} 未取得（4つ先までの四半期予想がそろわないため）`)]));
  }

  function models(c) {
    const title = '売上の機械的外挿（参考）';
    if (c.ext.reason) return card(title, `<p class="pm-muted">${esc(c.ext.reason)}</p>`);
    const rows = Object.entries(V.MODELS).map(([k, name]) => {
      const m = c.ext.models[k];
      return row([`${k} ${name}${k === 'F' ? `（×${c.ext.keep}）` : ''}`, pct(m.growth), big(m.revenue),
        esc(m.reason ?? m.warning ?? '')]);
    });
    return card(title, `<p class="pm-muted pm-small">${tag('model')} ${c.ext.fiscalYear}年度の売上。過去の成長率を延ばしただけで、予測ではありません。</p>`
      + table(title, ['モデル', '成長率', '売上', '備考'], rows));
  }

  function taxes(c) {
    if (!c.tax.length) return '';
    const entered = c.scenarios.base.years;
    return card('実効税率とEPS（Base）', table('税率の感応度', ['実効税率', ...entered.map(y => y.fiscalYear + '年度EPS')], [
      row(['入力した税率', ...entered.map(y => (fin(y.eps) ? usd(y.eps) : esc(y.reason)))]),
      ...c.tax.map(t => row([plain(t.rate), ...t.years.map(y => usd(y.eps))]))]));
  }

  // ── Analyst consensus ───────────────────────────────────────────────────

  /** Buttons and entry fields. The result below them is redrawn separately, so that typing is not lost. */
  function renderConsensus() {
    const field = (id, label, attrs) => `<label>${label}<input id="pmv-est-${id}" ${attrs}></label>`;
    $('pmv-consensus').innerHTML = card('市場予想との比較', `
      <p class="pm-muted pm-small">${tag('consensus')} アナリスト予想の平均と、自分のシナリオの差を見ます。予想は当たるとは限らず、正解ではありません。理論株価の計算には使わず、保存もしません。</p>
      <p><button type="button" class="btn btn-ghost" id="pmv-fetch">市場予想を取得</button></p>
      <div id="pmv-compare"></div>
      <details class="pmv-section"><summary>予想を手入力・JSONで追加</summary><div>
        <p class="pm-muted pm-small">出典と取得日のある数字だけを入れてください。AIが作った数字は市場予想ではありません。</p>
        <div class="pm-form">
          ${field('fiscalYear', '対象の会計年度', 'type="number" step="1"')}
          ${field('revenueM', '売上（百万ドル）', 'type="number" min="0" step="any"')}
          ${field('eps', 'EPS（ドル）', 'type="number" step="any"')}
          <label>EPSの基準<select id="pmv-est-epsBasis"><option value="">選んでください</option><option>GAAP</option><option>Non-GAAP</option></select></label>
          ${field('source', '出典', 'maxlength="200"')}
          ${field('retrievedAt', '取得日', 'type="date"')}
          <div><button type="button" class="btn btn-ghost" id="pmv-est-add">追加</button></div>
        </div>
        <label class="pmv-json">JSON<textarea id="pmv-est-json" rows="4" maxlength="20000" placeholder='[{"ticker":"${esc(s.ticker)}","fiscalYear":2028,"revenueM":1000,"eps":1.5,"epsBasis":"GAAP","source":"出典名","retrievedAt":"2026-12-01"}]'></textarea></label>
        <button type="button" class="btn btn-ghost" id="pmv-est-import">JSONを取り込む</button>
        <p class="pm-callout pm-small" id="pmv-est-status" role="status" hidden></p>
      </div></details>`, true);
  }

  async function fetchConsensus() {
    const mine = s, button = $('pmv-fetch');
    button.disabled = true;
    button.textContent = '取得しています…';
    const out = await root.PMApi.call(`/api/financials?ticker=${encodeURIComponent(mine.ticker)}&view=consensus`, { kind: '市場予想' });
    if (s !== mine) return;
    s.marketError = out.error ?? out.data.error ?? (Array.isArray(out.data.years) ? '' : '市場予想を取得できませんでした');
    if (!s.marketError) s.market = out.data;
    $('pmv-fetch').disabled = false;
    $('pmv-fetch').textContent = '市場予想を取得';
    renderResults();
  }

  function addEstimates(fromJson) {
    const say = text => { $('pmv-est-status').textContent = text; $('pmv-est-status').hidden = false; };
    const value = id => $('pmv-est-' + id).value.trim(), figure = id => (value(id) === '' ? null : Number(value(id)));
    let list;
    try {
      list = fromJson ? JSON.parse(value('json')) : [{ ticker: s.ticker, fiscalYear: figure('fiscalYear'), revenueM: figure('revenueM'), eps: figure('eps'),
        epsBasis: value('epsBasis') || null, source: value('source'), retrievedAt: value('retrievedAt') }];
      list = M.parseEstimates(list, s.ticker, new Date().toISOString().slice(0, 10));
    } catch (e) { return say('追加していません。' + (e instanceof SyntaxError ? 'JSONの形式が正しくありません。' : e.message)); }
    const same = (a, b) => a.fiscalYear === b.fiscalYear && a.source === b.source;
    s.typed = [...s.typed.filter(a => !list.some(b => same(a, b))), ...list];
    renderResults();
    return say(`${list.length}件を追加しました。`);
  }

  function renderComparison(c) {
    const unproven = s.marketBasis === 'GAAP' && !s.marketProof;              // GAAP by choice needs a source
    const market = s.market && M.providerEstimates(s.data, s.market, unproven ? null : s.marketBasis), list = M.compareEstimates(c, [...(market ?? []), ...s.typed]);
    const keys = Object.keys(c.scenarios), range = (x, f) => (fin(x.low) && fin(x.high) ? `<br><small>${f(x.low)}〜${f(x.high)}${x.count ? `・${x.count}人` : ''}</small>` : '');
    const vs = (v, g, f) => (fin(v) ? `${f(v)}<br><small>${fin(g) ? '市場予想比 ' + pct(g) : '比較なし'}</small>` : '—');
    const moved = x => [['30日前', x.ago30], ['90日前', x.ago90]].filter(([, v]) => v > 0 && x.avg > 0).map(([t, v]) => `${t}から ${pct(x.avg / v - 1)}`).join('<br>') || '—';
    const rows = list.flatMap(e => [
      row([`${e.fiscalYear}年度 売上`, big(e.revenue.avg) + range(e.revenue, big), ...keys.map(k => vs(e.scenarios[k].revenue, e.scenarios[k].revenueGap, big)), '—', `${esc(e.source)}<br><small>${esc(e.retrievedAt)}</small>`]),
      ...(fin(e.growth) ? [row([`${e.fiscalYear}年度 売上成長率`, pct(e.growth), ...keys.map(k => pct(e.scenarios[k].growth)), '—', ''])] : []),
      row([`${e.fiscalYear}年度 EPS<br><small>${esc(e.epsBasis ?? '基準不明')}</small>`, usd(e.eps.avg) + range(e.eps, usd), ...keys.map(k => vs(e.scenarios[k].eps, e.scenarios[k].epsGap, usd)), moved(e.eps),
        fin(e.per) ? `現在株価のPER ${times(e.per)}` : ''])]);
    const soft = list.filter(e => e.fiscalYear > c.base.fiscalYear && e.scenarios.bear.revenueGap > 0).map(e => e.fiscalYear + '年度');
    const b = s.market?.basis;
    const note = !b ? '' : `<p class="pm-small">EPSの基準：過去${b.compared}回の決算のうち、SECのGAAP EPSと一致したのは${b.same}回（${b.basis ? b.basis + 'と推定' : '判定できません'}）。過去の実績からの推定で、予想の基準が確認できたわけではありません。GAAPの場合だけ、自分のEPSとの差とPERを計算します。
      <label>EPSの基準 <select id="pmv-basis">${[['', '自動判定のまま'], ['GAAP', 'GAAPとして扱う'], ['Non-GAAP', 'Non-GAAPとして扱う']].map(([v, t]) =>
    `<option value="${v}"${(s.marketBasis ?? '') === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
      ${s.marketBasis === 'GAAP' ? `<label>確認した出典（必須） <input id="pmv-proof" maxlength="200" value="${esc(s.marketProof)}"></label>` : ''}
      ${unproven ? '出典を入れるまで、自動判定のまま計算します。' : ''}</p>`;
    $('pmv-compare').innerHTML = `${s.marketError ? `<p class="pm-callout" data-warn="true">取得失敗：${esc(s.marketError)}</p>` : ''}${note}
      ${soft.length ? `<p class="pm-callout pm-small" data-warn="true">Bearの売上が市場予想の平均を上回っています（${[...new Set(soft)].join('、')}）。下落シナリオとして強気すぎないか確認してください。</p>` : ''}
      ${rows.length ? table('市場予想との比較', ['年度・項目', '市場予想（平均）', ...keys.map(k => NAMES[k]), 'EPS予想の変化', '出典・PER'], rows)
    : `<p class="pm-muted pm-small">${s.market ? 'この会社の会計年度に合う予想がありません。' : '市場予想は未取得です。'}</p>`}`;
  }

  // ── Inputs ──────────────────────────────────────────────────────────────

  const at = path => path.split('.').reduce((o, k) => o?.[k], s.settings);
  const shown = (path, scale) => { const v = at(path); return fin(v) ? Number((v / scale).toFixed(4)) : ''; };
  const number = (label, path, scale) =>
    `<label>${label}<input type="number" step="any" data-path="${path}" data-scale="${scale}" value="${shown(path, scale)}"></label>`;
  const select = (label, path, options) => `<label>${label}<select data-path="${path}">${options.map(([v, t]) =>
    `<option value="${v}"${String(at(path)) === String(v) ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`;

  function yearFields(path, mode) {
    return number('売上成長率 %', path + '.revenueGrowth', 0.01) + (mode === 'simple'
      ? number('純利益率 %', path + '.simple.netMargin', 0.01) + number('株数の増減 %', path + '.simple.shareChange', 0.01)
      : number('営業利益率 %', path + '.detailed.operatingMargin', 0.01) + number('営業外損益（百万ドル）', path + '.detailed.nonOperatingIncome', 1e6)
        + number('実効税率 %', path + '.detailed.effectiveTaxRate', 0.01) + number('普通株主への調整（百万ドル、控除は負）', path + '.detailed.commonShareholderAdjustments', 1e6)
        + number('希薄化後加重平均株数（百万株）', path + '.detailed.dilutedWeightedAverageShares', 1e6)
        + number('期末の発行済株数（百万株、任意）', path + '.detailed.projectedOutstandingShares', 1e6));
  }

  const yearsNow = () => M.yearsNeeded(M.facts(s.data, s.settings).base.fiscalYear, s.settings);
  function renderScenarios() {
    const set = s.settings, need = yearsNow();
    for (const x of Object.values(set.scenarios)) for (const fy of need) if (!x.years.some(y => y.fiscalYear === fy)) x.years.push(M.blankYear(fy));
    const auto = set.growthModel && M.applyGrowth(s.data, set, set.growthModel);
    const growthAt = (from, key, fy) => from.scenarios[key].years.find(y => y.fiscalYear === fy)?.revenueGrowth;
    const scenario = key => `<fieldset class="pmv-scenario" data-scenario="${key}"><legend>${NAMES[key]}</legend>
      ${need.map(fy => `<h4>${fy}年度 ${tag(auto && growthAt(auto, key, fy) === growthAt(set, key, fy) ? 'model' : 'own')}</h4><div class="pmv-fields">
        ${yearFields(`scenarios.${key}.years.${set.scenarios[key].years.findIndex(y => y.fiscalYear === fy)}`, set.calculationMode)}</div>`).join('')}
      <h4>評価時点のPER ${tag('own')}</h4><div class="pmv-fields">${number('PER（倍）', `scenarios.${key}.forwardPer`, 1)}
        <label class="pmv-wide">PERの根拠（PERを入力したら必須）<textarea rows="2" maxlength="500" data-path="scenarios.${key}.reason">${esc(set.scenarios[key].reason)}</textarea></label></div></fieldset>`;
    $('pmv-scenarios').innerHTML = Object.keys(NAMES).filter(k => set.scenarios[k]).map(scenario).join('');
  }

  function renderInputs() {
    const f = M.facts(s.data, s.settings), set = s.settings, b = f.base;
    const first = b.fiscalYear ?? set.fiscalYear - 1, choices = [...new Set([first, first + 1, first + 2, first + 3, set.fiscalYear])].sort();
    const guided = set.base.guidance?.afterQuarter === f.latest.end ? set.base.guidance.revenue / 1e6 : '';
    const growths = Object.keys(M.EXTRAPOLATION).filter(k => fin(f.ext.models?.[k]?.growth)).map(k => [k, `${V.MODELS[k]}（${pct(f.ext.models[k].growth)}）`]);
    const burden = V.impliedBurden(f.ttm.operatingMargin, f.ttm.netMargin);
    $('pmv-inputs').innerHTML = card('前提の入力', `
      <div class="pm-form">
        ${select('計算モード', 'calculationMode', [['simple', '簡易：純利益率から計算'], ['detailed', '詳細：営業利益・税から計算']])}
        ${select('評価する年度末', 'fiscalYear', choices.map(y => [y, y + '年度末']))}
        ${select('PERの定義', 'perBasis', [['evalNextFy', '翌年度のEPS基準（Forward）'], ['evalTtm', '評価年度のEPS基準（TTM）']])}
        ${growths.length ? select('売上成長率の出発点', 'growthModel', [['', '選ぶか、下に直接入力'], ...growths]) : ''}
        <label>逆算する任意の株価（ドル）<input type="number" min="0" step="any" id="pmv-target" value="${s.target ?? ''}"></label>
        ${[['perMin', 'PERの下限'], ['perMax', 'PERの上限'], ['epsMin', 'EPSの下限'], ['epsMax', 'EPSの上限']].map(([k, t]) =>
    `<label>感応度表：${t}<input type="number" min="0" step="any" data-range="${k}" value="${s.range[k] ?? ''}"></label>`).join('')}
      </div>
      ${growths.length ? `<p class="pm-muted pm-small">${tag('model')} 出発点は過去の成長率を延ばした値で、予測や推奨ではありません。BearとBullは、過去205年度に翌年の売上が外れた幅（下位10%・上位10%）で、成長率が高いほど下に広くなります。2年目以降は成長率を0.7倍ずつ減らします。25社の通期決算の時点で検証した参考値で、年度の途中の精度は未検証です。確率を示す幅ではありません。</p>` : ''}
      <p class="pm-muted pm-small">選んだモードの入力だけを計算に使います。もう一方の入力は残りますが、結果には影響しません。EPSはGAAPの希薄化後。</p>
      <p class="pm-muted pm-small">${tag('actual')} 直近12か月：営業利益率 ${plain(f.ttm.operatingMargin)}、純利益率 ${plain(f.ttm.netMargin)}${fin(burden) ? `、税と営業外の差し引き負担 ${plain(burden)}` : ''}</p>
      <div id="pmv-scenarios"></div>
      <button type="button" class="btn btn-ghost" id="pmv-super">${set.scenarios.superBull ? 'Super Bullを削除' : 'Super Bullを追加'}</button>
      <details class="pmv-section" id="pmv-base"${b.revenue ? '' : ' open'}><summary>基準の値</summary><div>
        <div id="pmv-base-info"></div>
        <div class="pm-form">
          <label>次の四半期の会社予想売上（百万ドル）<input type="number" min="0" step="any" id="pmv-guidance" value="${guided}"></label>
          ${number('基準の会計年度（手入力）', 'base.fiscalYear', 1)}${number('基準の売上（手入力、百万ドル）', 'base.revenue', 1e6)}
          ${number('希薄化後株数（手入力、百万株）', 'base.dilutedShares', 1e6)}
          <label>現在株価（手入力、保存しません）<input type="number" min="0" step="any" id="pmv-own-price" value="${s.ownPrice ?? ''}"></label>
        </div>
        ${f.guidance.map(g => `<p class="pm-small pmv-guide"><button type="button" class="btn btn-ghost btn-sm" data-guidance="${g.mid}">会社予想 ${g.mid.toLocaleString('en-US')}百万ドルを使う</button> 原文：${esc(g.snippet)}</p>`).join('')}
        <p class="pm-muted pm-small">${f.guidance.length ? `自動抽出のため、<a href="${esc(s.data.guidance.url)}" target="_blank" rel="noopener">決算発表資料</a>を確認してから使ってください。` : '会社予想の候補は取得できていません。'}</p>
      </div></details>`, true);
    renderScenarios();
    renderBase();
  }

  /** What the calculation starts from; refreshed in place so that typing keeps its focus. */
  function renderBase() {
    const f = M.facts(s.data, s.settings), b = f.base;
    const quarters = b.quarters.map(q => `${big(q.revenue)} ${tag(q.source)}`).join(' ＋ ');
    $('pmv-base').firstElementChild.textContent = `基準の値（${b.revenue ? `${b.fiscalYear}年度の売上 ${big(b.revenue)}` : '未確認'}）`;
    $('pmv-base-info').innerHTML = `<p class="pm-small">${b.source === 'own' ? tag('own') + ' 手入力の売上を使っています。' : quarters ? '売上の内訳：' + quarters : esc(f.ext.reason) + '。会計年度と売上を手入力してください。'}</p>
      <p class="pm-small">希薄化後加重平均株数 ${fin(b.dilutedShares) ? (b.dilutedShares / 1e6).toFixed(1) + '百万株' : '—'} ${tag(b.sharesSource)}／最新の決算 ${esc(f.latest.end)}（提出 ${esc(f.latest.filed)}）</p>`;
  }

  function change(event) {
    // `input` has already applied a typed value; redrawing on `change` would remove the field the
    // user is moving to. Only a select redraws the form.
    const el = event.target, path = el.dataset.path, years = yearsNow().join();
    if (event.type === 'change' && el.tagName !== 'SELECT') return;
    if (el.id === 'pmv-own-price') s.ownPrice = Number(el.value) > 0 ? Number(el.value) : null;
    else if (el.id === 'pmv-target') s.target = Number(el.value) > 0 ? Number(el.value) : null;
    else if (el.dataset.range) s.range[el.dataset.range] = Number(el.value);
    else if (path === 'growthModel') {
      if (el.value && el.value !== s.settings.growthModel) s.settings = M.applyGrowth(s.data, s.settings, el.value);
      else if (!el.value) s.settings.growthModel = null;
      s.dirty = true;
    } else if (el.id === 'pmv-guidance') {
      s.settings.base.guidance = Number(el.value) > 0 ? { afterQuarter: s.data.latest.end, revenue: Number(el.value) * 1e6 } : null;
      s.dirty = true;
    } else if (path) {
      const keys = path.split('.'), last = keys.pop(), target = keys.length ? at(keys.join('.')) : s.settings;
      const value = !el.dataset.scale ? (last === 'fiscalYear' ? Number(el.value) : el.value)
        : el.value === '' ? null : Number((Number(el.value) * Number(el.dataset.scale)).toPrecision(12));
      if (target[last] !== value) s.dirty = true;
      target[last] = value;
      if (last === 'revenueGrowth') el.closest('.pmv-fields').previousElementSibling.querySelector('.pmv-src').outerHTML = tag('own');
    } else return;
    if (event.type === 'change') {
      const isOpen = $('pmv-base').open;
      renderInputs();
      $('pmv-base').open = isOpen;
      $('pmv-inputs').querySelector(`[data-path="${path}"]`).focus();
    } else {
      renderBase();
      if (years !== yearsNow().join()) renderScenarios();       // a typed base year, outside the scenario fields
    }
    renderResults();
  }

  // ── Steps guide: which step is next, and a pulsing mark on the field to fill. Never fills anything in.
  const guideView = (c = M.compute(s.data, s.settings, price())) => s && { settings: s.settings, compute: c, need: yearsNow(),
    growthChoice: Boolean($('pmv-inputs').querySelector('[data-path="growthModel"]')), dirty: s.dirty, saved: s.history.length,
    canSave: s.revision !== null, memo: $('pmv-reason')?.value ?? '' };

  function renderGuide(c) {
    const g = G.steps(s && guideView(c)), done = g.steps.filter(x => x.done).length, list = $('pmv-steps');
    const before = list.querySelectorAll('[data-done="true"]').length;
    list.style.setProperty('--pmv-progress', String(done / (g.steps.length - 1 || 1)));
    list.innerHTML = g.steps.map((x, i) => `<li data-done="${x.done}"${x.current ? ' aria-current="step"' : ''}${x.done && i >= before && before !== done ? ' data-new="true"' : ''}>
      <button type="button" data-step="${i}"${x.target ? '' : ' disabled'}><span class="pmv-step-no" aria-hidden="true">${x.done ? '✓' : i + 1}</span>
      <span>${esc(x.label)}</span><span class="pmv-sr">${x.done ? '（完了）' : x.current ? '（次の手順）' : ''}</span></button></li>`).join('');
    const next = g.next === null ? null : g.steps[g.next];
    $('pmv-step-hint').textContent = next ? `次の手順 ${g.next + 1}／${g.steps.length}：${next.hint}` : 'すべての手順が終わりました。前提を変えると、結果はすぐに計算し直されます。';
    document.querySelectorAll('.pmv-next').forEach(el => el.classList.remove('pmv-next'));
    document.querySelectorAll('.pmv-next-label').forEach(el => el.classList.remove('pmv-next-label'));
    const el = next?.target && document.querySelector(next.target);
    if (!el || next.key === 'result') return;
    el.classList.add('pmv-next');
    (el.closest('label') ?? (el.id && document.querySelector(`label[for="${el.id}"]`)))?.classList.add('pmv-next-label');
  }

  function goToStep(event) {
    const b = event.target.closest('button[data-step]');
    if (!b) return;
    const target = G.steps(s && guideView()).steps[b.dataset.step].target, el = target && document.querySelector(target);
    if (!el) return;
    for (let d = el.closest('details'); d; d = d.parentElement?.closest('details')) d.open = true;
    el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    if (el.matches('input, select, textarea, button')) el.focus({ preventScroll: true });
  }

  // ── Save and history ────────────────────────────────────────────────────

  function renderSave(message = '') {
    const result = o => (fin(o?.theoreticalPrice) ? usd(o.theoreticalPrice) : fin(o?.eps) ? 'EPS ' + usd(o.eps) : '—');
    const rows = s.history.map((h, i) => row([time(h.createdAt), esc(h.reason), h.inputs.calculationMode === 'simple' ? '簡易' : '詳細',
      ...['bear', 'base', 'bull'].map(k => result(h.outputs[k])), esc(h.source.periodEnd),
      `<button type="button" class="btn btn-ghost btn-sm" data-restore="${i}">前提を読み込む</button>`]));
    $('pmv-save').innerHTML = `<h3>保存と分析履歴</h3>
      <p class="pm-muted pm-small">前提と結果に加えて、計算に使った決算の値と提出番号を残します。履歴は変更・削除できません。株価と、株価から計算した値（上昇余地、ストレステスト）は保存しません。</p>
      <div class="pm-form"><label>分析の根拠・メモ<input id="pmv-reason" maxlength="500" placeholder="例：第3四半期の決算を反映"></label>
        <label>投資仮説の評価（任意）<select id="pmv-verdict"><option value="">選ばない</option>${['改善', '維持', '要注意', '悪化'].map(v => `<option>${v}</option>`).join('')}</select></label>
        <div><button type="button" class="btn btn-primary" id="pmv-store"${s.revision === null ? ' disabled' : ''}>保存して履歴に残す</button></div></div>
      <p class="pm-callout pm-small" id="pmv-save-status" role="status"${message || s.saveError ? '' : ' hidden'}>${esc(message || s.saveError)}</p>
      ${rows.length ? table('分析履歴', ['日時', '根拠', 'モード', 'Bear（当時）', 'Base（当時）', 'Bull（当時）', '決算期', '操作'], rows) : '<p class="pm-muted pm-small">履歴はまだありません。</p>'}`;
    renderGuide();
  }

  async function store() {
    const mine = s, note = $('pmv-reason').value.trim(), verdict = $('pmv-verdict').value;
    const reason = note && verdict ? `【${verdict}】${note}` : note;
    const say = text => { $('pmv-save-status').textContent = text; $('pmv-save-status').hidden = false; };
    if (!reason) return say('分析の根拠を入力してください。');
    const payload = M.clone(s.settings), snapshot = M.snapshot(s.data, payload, reason);
    $('pmv-store').disabled = true;
    try {
      mine.revision = await root.PMCloud.saveValuation(mine.ticker, payload, snapshot, mine.revision);
    } catch (e) {
      if (s !== mine) return undefined;
      $('pmv-store').disabled = false;
      return say('保存できませんでした。' + (e?.code === 'conflict' ? e.message
        : String(e?.code).includes('permission-denied') ? '保存の許可がありません。' : '接続を確認して、もう一度お試しください。'));
    }
    mine.history.unshift({ ...snapshot, createdAt: new Date().toISOString() });
    mine.restored = mine.against = null;
    mine.dirty = JSON.stringify(mine.settings) !== JSON.stringify(payload);   // edited while saving
    if (s === mine) { renderSave('保存しました。'); renderResults(); }
    return undefined;
  }

  function click(event) {
    const b = event.target.closest('button');
    if (!b) return;
    if (b.id === 'pmv-store') { store(); return; }
    if (b.id === 'pmv-fetch') { fetchConsensus(); return; }
    if (b.id === 'pmv-est-add' || b.id === 'pmv-est-import') { addEstimates(b.id === 'pmv-est-import'); return; }
    if (b.dataset.guidance) s.settings.base.guidance = { afterQuarter: s.data.latest.end, revenue: Number(b.dataset.guidance) * 1e6 };
    else if (b.dataset.restore) {
      if (s.dirty && !root.confirm('未保存の変更を破棄して、この履歴の前提を読み込みますか？')) return;
      s.settings = M.clone(s.history[b.dataset.restore].inputs);
      s.restored = s.history[b.dataset.restore].createdAt;
    } else if (b.id === 'pmv-super') {
      if (s.settings.scenarios.superBull) delete s.settings.scenarios.superBull;
      else s.settings.scenarios.superBull = M.clone(s.settings.scenarios.bull);
    } else return;
    s.dirty = true;
    renderInputs();
    renderResults();
  }

  // ── DCF and reverse DCF (research) ──────────────────────────────────────

  function renderDcf() {
    const c = M.compute(s.data, s.settings, price()), f = F.start(s.data, c.base.dilutedShares);
    const round = v => (fin(v) ? Number((v * 100).toFixed(1)) : null);
    // Starting points the owner can change: today's FCF margin and the Base plan's growth.
    s.dcf.margin ??= f.fcfMargin > 0 ? round(f.fcfMargin) / 100 : null;
    const field = (key, label, scale, step) => `<label>${label}<input type="number" inputmode="decimal" step="${step}" data-dcf="${key}" data-scale="${scale}"
      value="${fin(s.dcf[key]) && (key !== 'growth' || s.dcf.growthOwn) ? Number((s.dcf[key] / scale).toPrecision(10)) : ''}"></label>`;
    const choice = (key, label, options) => `<label>${label}<select data-dcf="${key}">${options.map(([v, text]) =>
      `<option value="${v}"${s.dcf[key] === v ? ' selected' : ''}>${text}</option>`).join('')}</select></label>`;
    $('pmv-dcf').innerHTML = card('簡易DCF・Reverse DCF（研究・参考値）', `
      <p class="pm-muted pm-small">フリーキャッシュフロー（営業CF − 設備投資）を割り引いた参考値です。上のPERによる理論株価とは別の方法で、入力は保存しません。
        Reverse DCFは、ここで決めた割引率・利益率・年数のもとで、今の株価と整合する売上成長率を逆算します。市場が実際に期待している成長率そのものではありません。</p>
      <div class="pmv-fields">
        ${field('discount', '割引率 %', 0.01, 0.1)}${field('terminal', '永久成長率 %', 0.01, 0.1)}${field('years', '予測年数', 1, 1)}
        ${field('margin', '最終年のFCFマージン（株式報酬を引く前）%', 0.01, 0.1)}${field('growth', 'DCFの売上成長率（年平均）%（空欄はBaseの計画）', 0.01, 0.1)}
        ${choice('sbc', '株式報酬', [['deduct', 'FCFから差し引く'], ['keep', '差し引かない']])}
        ${choice('shares', '株数', [['diluted', '希薄化後の加重平均株数'], ['outstanding', '発行済株式数（決算書の表紙）']])}
        ${field('cashOwn', '現金と有価証券（百万ドル、空欄はSECの値）', 1e6, 1)}${field('debtOwn', '借入金（百万ドル、空欄はSECの値）', 1e6, 1)}
        ${field('sharesOwn', '株数（百万株、空欄は上で選んだ値）', 1e6, 0.1)}
      </div>
      <div id="pmv-dcf-out"></div>`);
  }

  /**
   * While the DCF growth field is empty, it follows the Base plan: the plan's rate for the plan's years, then
   * fading to the perpetual growth by the last year (rounded to 0.1%), shown as the placeholder.
   */
  function followBase(c) {
    const b = c.scenarios.base, g = F.fadeGrowth(b?.plannedGrowth, b?.reverse?.years, s.dcf.years, s.dcf.terminal);
    const base = fin(g) ? Number((g * 100).toFixed(1)) / 100 : null;
    s.dcf.plan = base === null ? null : { growth: b.plannedGrowth, years: Math.min(b.reverse.years, s.dcf.years) };
    const input = document.querySelector('#pmv-dcf [data-dcf=growth]');
    if (input) input.placeholder = base === null ? 'Baseの計画なし' : `Base換算 ${(base * 100).toFixed(1)}`;
    if (!s.dcf.growthOwn) s.dcf.growth = base;
  }

  /** The inputs of one variant: stock-based pay taken out of both FCF margins, or not. */
  function dcfInputs(f, deduct) {
    const d = s.dcf, cut = deduct ? f.sbcMargin : 0;
    const shares = d.sharesOwn ?? (d.shares === 'outstanding' ? f.shares.outstanding : f.shares.diluted);
    return { revenue: f.revenue, fcfMargin: fin(f.fcfMargin) && fin(cut) ? f.fcfMargin - cut : null, margin: fin(d.margin) && fin(cut) ? d.margin - cut : null,
      discount: d.discount, terminal: d.terminal, years: d.years, growth: d.growth, cash: d.cashOwn ?? f.cash, debt: d.debtOwn ?? f.debt, shares };
  }

  function renderDcfOut(c) {
    if (!$('pmv-dcf-out')) return;
    followBase(c);
    const f = F.start(s.data, c.base.dilutedShares), now = price(), d = s.dcf;
    const deduct = d.sbc === 'deduct', p = dcfInputs(f, deduct);
    const at = x => (x ? `<span class="pm-muted">（${esc(x)}時点）</span>` : '');
    const items = list => list.map(x => `${esc(x.name)} ${x.used ? big(x.val) + at(x.end) : x.val === null ? '<span class="pm-muted">SECに項目なし</span>'
      : `<span class="pm-muted">使わない（${esc(x.end)}の古い値）</span>`}`).join('<br>');
    const sharesText = d.sharesOwn ? `${(d.sharesOwn / 1e6).toFixed(1)}百万株 ${tag('own')}` : d.shares === 'outstanding'
      ? (f.shares.outstanding ? `${(f.shares.outstanding / 1e6).toFixed(1)}百万株（発行済、${esc(f.shares.outstandingAsOf)}）` : '発行済株式数がSECにありません')
      : `${fin(f.shares.diluted) ? (f.shares.diluted / 1e6).toFixed(1) : '—'}百万株（希薄化後の加重平均、${esc(f.shares.dilutedAsOf ?? '')}期）`;
    const facts = table('DCFの出発点', ['項目', '値'], [
      row([`売上（直近12か月） ${tag('actual')}`, big(f.revenue) + at(f.asOf)]),
      row([`FCF（直近12か月） ${tag('actual')}`, big(f.fcf) + (fin(f.fcfMargin) ? `（マージン ${plain(f.fcfMargin)}）` : '')]),
      row([`株式報酬（直近12か月） ${tag('actual')}`, f.sbc === null ? 'SECに項目なし' : `${big(f.sbc)}（売上の ${plain(f.sbcMargin)}）`]),
      row([`現金と有価証券 ${fin(d.cashOwn) ? tag('own') : tag('actual')}`, fin(d.cashOwn) ? big(d.cashOwn) : items(f.cashItems)]),
      row([`借入金 ${fin(d.debtOwn) ? tag('own') : tag('actual')}`, fin(d.debtOwn) ? big(d.debtOwn) : items(f.debtItems)]),
      row(['株数', sharesText])]);
    const stop = text => { $('pmv-dcf-out').innerHTML = facts + `<p class="pm-callout pm-small" data-warn="true">計算できません：${esc(text)}</p>`; };
    if (deduct && f.sbcMargin === null) return stop('株式報酬のデータがないため差し引けません。「株式報酬」を「差し引かない」にしてください');
    const why = F.problem(p);
    if (why) return stop(why);
    const growth = x => (x.reason ? `<span class="pm-muted">${esc(x.reason)}</span>` : x.below !== undefined ? `${pct(x.below, 0)}未満`
      : x.above !== undefined ? `${pct(x.above, 0)}超` : `年平均 ${pct(x.growth)}`);
    const both = [['株式報酬を引く前のFCF', false], ['株式報酬を引いたFCF', true]].filter(([, cut]) => !cut || f.sbcMargin !== null)
      .map(([name, cut]) => {
        const q = dcfInputs(f, cut), back = now ? F.implied(q, now) : null, scale = back?.growth != null ? F.value({ ...q, growth: back.growth }) : null;
        return row([name + (cut === deduct ? '（下の表）' : ''), back ? growth(back) : '—', scale ? `約${scale.revenueMultiple.toFixed(1)}倍（${big(scale.finalRevenue)}）` : '—',
          scale ? big(scale.finalFcf) : '—']);
      });
    const v = F.value(p), shown = v.rows ? v : null;
    const reverse = `<h4>Reverse DCF：今の株価と整合する売上成長率</h4>
      ${now ? `<p class="pm-small">株価 ${usd(now)}、${p.years}年間、FCFマージンが最終年に${plain(d.margin)}（株式報酬を引く前）、割引率${plain(p.discount)}・永久成長率${plain(p.terminal)}の場合です。</p>
      ${table('今の株価と整合する売上成長率', ['FCFの定義', '売上成長率', `${p.years}年後の売上（今の何倍か）`, `${p.years}年後のFCF`], both)}
      ${table('整合する売上成長率（予測年数×割引率）', ['予測年数', ...[-0.02, 0, 0.02].map(x => `割引率 ${plain(p.discount + x)}`)],
    F.impliedTable(p, now).map(r => row([`${r.years}年`, ...r.cells.map(growth)])))}` : '<p>株価がないため逆算できません。</p>'}`;
    const warn = [shown?.terminalShare >= 0.8 ? `企業価値の${plain(shown.terminalShare)}が${p.years}年目より先の分で、長期の前提に強く依存しています。` : '',
      shown?.debtShare >= 0.2 ? `借入金が企業価値の${plain(shown.debtShare)}あります。この簡易モデルは支払利息を差し引いたFCFを使うため、借入の多い企業では信頼性が下がります。` : '']
      .filter(Boolean).map(t => `<p class="pm-callout pm-small" data-warn="true">${esc(t)}</p>`).join('');
    const dcf = `<h4>DCF：入力した成長率での1株あたり価値</h4>
      <p>${v.reason ? esc(v.reason) : `<b>${usd(v.price)}</b>${now ? `（現在株価との差 <span class="${cls(v.price / now - 1)}">${pct(v.price / now - 1)}</span>）` : ''}。
        ${v.explicitPv < 0 ? `予測期間${p.years}年のFCFの現在価値はマイナスで、価値はすべて${p.years}年目より先（永久成長）の分です。`
    : `企業価値のうち <b>${plain(v.terminalShare)}</b> が${p.years}年目より先（永久成長）の分です。`}
        ${p.years}年後の売上は今の約${v.revenueMultiple.toFixed(1)}倍です。`}
      <br><span class="pm-muted pm-small">適用した売上成長率：${fin(p.growth) ? `年${plain(p.growth)}` : '—'}（${d.growthOwn ? '手入力' : d.plan && d.plan.years < p.years
    ? `一定成長率に換算、Baseの計画からの機械的な換算値。Baseの年${plain(d.plan.growth)}を${d.plan.years}年続け、その後${p.years}年目に永久成長率${plain(p.terminal)}まで直線で近づけた場合と、${p.years}年目の売上が等しくなる率です。途中の年の売上・FCFはその経路と異なります`
    : `Baseの計画の率をそのまま${p.years}年`}）</span></p>${warn}
      ${v.reason ? '' : table('1株あたり価値（割引率×永久成長率）', ['割引率', ...[-0.01, 0, 0.01].map(x => `永久成長率 ${plain(p.terminal + x)}`)],
    F.valueTable(p).map(r => row([plain(r.discount), ...r.cells.map(x => (x.reason ? '—' : usd(x.price)))])))}`;
    $('pmv-dcf-out').innerHTML = facts + reverse + dcf + `<ul class="pm-muted pm-small">
      <li>簡易FCFベースのDCFです。営業CFは支払利息を差し引いた後の値なので、割引率は厳密な資本コスト（WACC）ではありません。</li>
      <li>株式報酬を差し引く場合は、今の売上比のまま将来も差し引き、株数は増やしません（二重に数えないため）。差し引かない場合、将来の希薄化は入っていません。</li>
      <li>現金と借入は、現金と同じ決算日の貸借対照表にある項目だけを使います。リース負債は含みません。</li>
      <li>高成長企業では価値の大半が遠い将来の分になり、割引率と永久成長率の小さな違いで大きく変わります。参考値として見てください。</li></ul>`;
    return undefined;
  }

  function changeDcf(e) {
    const key = e.target.dataset.dcf;
    if (!key || (e.type !== 'input' && e.target.tagName !== 'SELECT')) return;
    if (e.target.tagName === 'SELECT') s.dcf[key] = e.target.value;
    else {
      const raw = e.target.value.trim(), n = raw === '' ? null : Number(raw) * Number(e.target.dataset.scale);
      s.dcf[key] = key === 'years' ? (n === null ? null : Math.round(n)) : n === null || !Number.isFinite(n) ? null : Number(n.toPrecision(12));
      if (key === 'growth') s.dcf.growthOwn = raw !== '';            // cleared: follows the Base plan again
    }
    renderDcfOut(M.compute(s.data, s.settings, price()));
  }

  // ── Across holdings ─────────────────────────────────────────────────────

  let comparing = 0;
  async function compareAll() {
    const mine = ++comparing, say = (text, warn = false) => {
      $('pmv-across-status').textContent = text; $('pmv-across-status').dataset.warn = String(warn); $('pmv-across-status').hidden = !text;
    };
    const quotes = root.PMApp?.market?.()?.quotes ?? {};
    const list = P.holdings(root.PMApp?.state?.()).filter(h => h.shares > 0 || h.targetPct > 0)
      .map(h => ({ ...h, marketUsd: quotes[h.ticker]?.usd > 0 ? quotes[h.ticker].usd * h.shares : null }));   // the portfolio's own value
    $('pmv-across-out').innerHTML = '';
    if (!list.length) return say('保有銘柄と目標配分がありません。', true);
    $('pmv-across').disabled = true;
    say(`${list.length}銘柄の保存した分析と決算データを読み込んでいます…`);
    if (!root.PMCloud && root.PMCloudReady) await Promise.race([root.PMCloudReady, new Promise(r => setTimeout(r, 5000))]);
    if (!(await root.PMCloud?.idToken?.().catch(() => null))) {
      if (mine === comparing) { $('pmv-across').disabled = false; say('保存した分析を読むには、ログインが必要です。「設定・データ管理」からログインしてください。', true); }
      return undefined;
    }
    const one = async holding => {
      const saved = await loadSaved(holding.ticker);
      if (saved.error) return { holding, item: { error: saved.payload === null && /新しい版/.test(saved.error) ? saved.error : '保存した分析を読み込めませんでした。' } };
      if (!saved.payload) return { holding, item: { c: null } };          // no analysis: nothing is assumed for it
      const out = await root.PMApi.call(`/api/financials?ticker=${encodeURIComponent(holding.ticker)}&view=valuation`, { kind: '理論株価分析' });
      if (out.error || !out.data?.latest) return { holding, item: { error: out.error ?? 'SECに四半期の売上データがありません。' } };
      try {
        const yearEnd = out.data.annual?.at(-1)?.end.slice(5);               // the date compute() annualises to
        return { holding, item: { c: M.compute(out.data, saved.payload, out.data.quote?.price ?? null), fiscalYear: saved.payload.fiscalYear,
          evalDate: yearEnd ? `${saved.payload.fiscalYear}-${yearEnd}` : null,
          savedAt: saved.history[0]?.createdAt ?? null, stale: Boolean(saved.history[0] && saved.history[0].source.periodEnd < out.data.latest.end) } };
      } catch { return { holding, item: { error: '保存した前提で計算できませんでした。' } }; }
    };
    const results = [];
    for (let i = 0; i < list.length; i += 3) results.push(...await Promise.all(list.slice(i, i + 3).map(one)));   // three at a time
    if (mine !== comparing) return undefined;
    $('pmv-across').disabled = false;
    const fx = root.PMApp?.market?.()?.fx, fresh = root.PMMarket?.fxStatus(fx) === 'ready';
    const out = P.compare(results, fx?.rate > 0 ? fx.rate : null);
    say('');
    $('pmv-across-out').innerHTML = compared(out, fx, fresh);
    return undefined;
  }

  function compared(out, fx, fresh) {
    const yen = v => (fin(v) ? '¥' + Math.round(v).toLocaleString('ja-JP') : '—');
    const STATUS = { ok: '', partial: '一部のシナリオのみ', none: '未分析', error: '取得失敗', expired: '前提の見直しが必要' };
    const scenario = (r, k) => {
      const x = r.scenarios?.[k];
      if (!x) return '—';
      if (!x.price) return `<span class="pm-muted">${esc(x.reason)}</span>`;
      return `${usd(x.price)}<br><span class="${cls(x.upside)}">${pct(x.upside)}</span>${fin(x.perYear) ? `<br><span class="pm-muted">年率 ${pct(x.perYear)}</span>` : ''}`;
    };
    const name = r => `<button type="button" class="btn btn-ghost pm-small" data-open="${esc(r.ticker)}">${esc(r.ticker)}</button>`;
    const state = r => [STATUS[r.status], r.reason && r.status !== 'none' ? esc(r.reason) : '', r.stale ? '<b>再評価が必要</b>' : '']
      .filter(Boolean).join('<br>') || '—';
    const keys = ['bear', 'base', 'bull'], t = out.total;
    const prices = table('銘柄ごとの理論株価', ['銘柄', '保有株数', '目標比率', '想定評価日', '現在株価', ...keys.map(k => NAMES[k]), '状態'],
      out.rows.map(r => row([name(r), r.shares.toLocaleString('ja-JP'), fin(r.targetPct) ? r.targetPct + '%' : '—',
        r.evalDate ? `${esc(r.evalDate)}<br><span class="pm-muted">${esc(r.fiscalYear)}年度</span>` : '—',
        usd(r.price), ...keys.map(k => scenario(r, k)), state(r)])));
    const money = v => (out.fx ? yen(v.jpy) : usd(v.usd));
    const held = out.rows.filter(r => r.status === 'ok' && r.shares > 0);
    const totalCell = x => `<b>${money(x)}</b>${fin(x.upside) ? `<br><span class="${cls(x.upside)}">${pct(x.upside)}</span>` : ''}`
      + (fin(x.perYear) ? `<br><span class="pm-muted">年率 ${pct(x.perYear)}</span>` : '');
    const label = !t ? '' : t.sameDate ? `<b>合計</b><br><span class="pm-muted">${esc(t.date)}時点（想定）</span>` : '<b>参考合算</b><br><span class="pm-muted">評価時点が違う</span>';
    const values = t ? table('将来評価額', ['銘柄', '現在', ...keys.map(k => NAMES[k])], [
      ...held.map(r => row([esc(r.ticker), money(r), ...keys.map(k => money(r.scenarios[k]))])),
      row([label, `<b>${money(t)}</b>`, ...keys.map(k => totalCell(t.scenarios[k]))])]) : '';
    const rateAt = fx?.at ? time(new Date(fx.at).toISOString()) : fx?.date ?? '';
    const notes = !t ? ['集計できる保有銘柄がありません（保存した分析があり、Bear・Base・Bullの理論株価がそろった保有銘柄だけを集計します）。'] : [
      'それぞれの保有銘柄が、同じ名前のシナリオになった場合の条件付きの合計です。確率や最大損失を示すものではありません。想定評価日は、保存した会計年度に直近の通期決算の月日を当てたもので、実際の決算日とずれることがあります。',
      t.sameDate ? '' : `想定評価日が銘柄ごとに違うため（${t.dates.map(d => d ?? '不明').join('・')}）、時点の違う値を足した参考合算です。上昇余地と年率は出しません。`,
      fin(t.coverage) ? `分析カバー率 ${plain(t.coverage)}：保有株式の評価額のうち、この合計に含まれる割合です。残りは含みません。カバー率はポートフォリオ側の株価、合計の「現在」は理論株価分析で取得した株価で計算しているため、数%ずれることがあります。`
        : '保有株式すべての株価がそろっていないため、分析カバー率を計算できません。',
      t.stale.length ? `再評価が必要な銘柄を含みます：${t.stale.join('、')}（合計の現在評価額の ${plain(t.staleShare)}）。前回の前提のままです。` : ''
    ];
    notes.push(out.left.length ? `合計に含めていない保有銘柄：${out.left.join('、')}（保存した分析がない、取得に失敗した、理論株価がそろっていない、または想定評価日を過ぎた）。` : '',
      out.fx ? `為替は ${out.fx.toFixed(2)}円/ドル（${rateAt}${fresh ? '' : '、最新ではないレート'}）に固定した円換算です。将来の為替の変動は含みません。`
        : '為替を取得できていないため、ドル建てで表示しています。',
      '配当・税・手数料と現金は含みません。理論株価の差だけを理由に、配分や売買計画を変えることはしません。');
    return `<h4>銘柄ごとの理論株価</h4>${prices}${values ? `<h4>${out.fx ? '円建ての' : ''}将来評価額（保有株数 × 理論株価）</h4>${values}` : ''}
      <ul class="pm-muted pm-small">${notes.filter(Boolean).map(n => `<li>${esc(n)}</li>`).join('')}</ul>`;
  }

  function init() {
    $('pmv-across').addEventListener('click', compareAll);
    $('pmv-dcf').addEventListener('input', changeDcf);
    $('pmv-dcf').addEventListener('change', e => { if (e.target.tagName === 'SELECT') changeDcf(e); });
    $('pmv-across-out').addEventListener('click', e => {
      const b = e.target.closest('button[data-open]');
      if (!b) return;
      $('pmv-ticker').value = b.dataset.open;
      $('pmv-form').requestSubmit();
      $('pmv-ticker').scrollIntoView({ block: 'start' });
    });
    $('pmv-form').addEventListener('submit', open);
    $('pmv-steps').addEventListener('click', goToStep);
    $('pmv-save').addEventListener('input', e => { if (e.target.id === 'pmv-reason') renderGuide(); });
    renderGuide();
    $('pmv-ticker').addEventListener('focus', () => {
      $('pmv-tickers').innerHTML = root.PMApi.knownTickers().map(t => `<option value="${esc(t)}"></option>`).join('');
    });
    for (const type of ['input', 'change']) $('pmv-inputs').addEventListener(type, change);
    $('pmv-body').addEventListener('click', click);
    $('pmv-detail').addEventListener('change', e => {
      if (e.target.id !== 'pmv-against') return;
      s.against = Number(e.target.value);
      renderResults();
      $('pmv-against').focus();
    });
    $('pmv-consensus').addEventListener('change', e => {
      if (e.target.id === 'pmv-basis') s.marketBasis = e.target.value || null;
      else if (e.target.id === 'pmv-proof') s.marketProof = e.target.value.trim();
      else return;
      renderResults();
      (e.target.id === 'pmv-basis' && $('pmv-proof') || $('pmv-basis')).focus();
    });
    root.addEventListener('beforeunload', e => { if (s?.dirty) e.preventDefault(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})(globalThis);
