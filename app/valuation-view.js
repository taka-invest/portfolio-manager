'use strict';
// 理論株価分析の画面。計算は research/valuation.js と app/valuation-model.js。
// Typing recalculates on this page without any request; only "分析する" and "保存" talk to a server.
((root) => {
  const M = root.PMValuationModel, V = root.PMValuation;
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
    $('pmv-ticker').value = ticker;
    $('pmv-body').hidden = true;
    status(ticker + ' の決算データを取得しています…');
    const [out, saved] = await Promise.all([
      root.PMApi.call(`/api/financials?ticker=${encodeURIComponent(ticker)}&view=valuation`, { kind: '理論株価分析' }), loadSaved(ticker)]);
    if (mine !== request) return undefined;                       // a newer request replaced this one
    if (out.error) return status('取得失敗：' + out.error, true);
    if (!out.data.latest) return status('取得失敗：SECに四半期の売上データがありません。', true);
    s = { ticker, data: out.data, settings: saved.payload ?? M.defaults(out.data), isSaved: Boolean(saved.payload), revision: saved.revision,
      history: saved.history, saveError: saved.error, ownPrice: null, target: null, dirty: false };
    status('');
    $('pmv-body').hidden = false;
    renderInputs();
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
    renderSummary(c);
    if (!c.base.revenue) { $('pmv-detail').innerHTML = ''; return; }       // nothing to calculate from yet
    const opened = Object.fromEntries([...$('pmv-detail').querySelectorAll('details')].map(d => [d.firstElementChild.textContent, d.open]));
    $('pmv-detail').innerHTML = matrix(c) + reverse(c) + perList(c) + models(c) + taxes(c);
    $('pmv-detail').querySelectorAll('details').forEach(d => { d.open = opened[d.firstElementChild.textContent] ?? d.open; });
  }

  function renderSummary(c) {
    const p = price(), q = s.data.quote;
    const cards = Object.entries(c.scenarios).map(([key, x]) => `<div class="pmv-card" data-scenario="${key}">
      <small>${NAMES[key]}・${s.settings.fiscalYear}年度末</small>
      <strong>${usd(x.result.price)}</strong>
      ${x.result.reason ? `<span>${esc(x.result.reason)}</span>` : `
        <span class="${cls(x.result.upside)}">上昇余地 ${fin(x.result.upside) ? pct(x.result.upside) : '—（株価未取得）'}</span>
        <span>${x.epsYear}年度EPS ${usd(x.result.eps)} × ${times(x.per.value)}${x.per.stressTest ? '（共通圧縮）' : ''}</span>
        ${fin(x.result.marketCap) ? `<span>理論時価総額 ${big(x.result.marketCap)}</span>` : ''}`}
      <span>必要な売上成長率 <b>${fin(x.required.growth) ? '年' + pct(x.required.growth) : '—'}</b></span>
      <span>入力した売上成長率 ${fin(x.plannedGrowth) ? '年' + pct(x.plannedGrowth) : '—'}</span></div>`).join('');
    const notes = [...c.warnings];
    if (!c.base.revenue) notes.unshift('基準の会計年度と売上を確認できません。「基準の値」に手入力すると計算できます。');
    else if (!s.isSaved) notes.unshift('保存した設定がありません。下の数値は、過去の実績を機械的に延ばした仮の初期値で、予測ではありません。');
    if (Object.values(c.scenarios).some(x => x.per.stressTest)) {
      notes.push(`PERが未入力のシナリオは、現時点の翌年度EPS基準PER（${times(c.nowNextFy.value)}）から一律${plain(s.settings.compression)}圧縮した比較用の値です。評価には、銘柄ごとのPERを入力してください。`);
    }
    if (new Set(Object.values(c.scenarios).map(x => x.per.method).filter(Boolean)).size > 1) {
      notes.push('PERの決め方がシナリオごとに違うため、シナリオ同士の株価は比べられません。');
    }
    $('pmv-summary').innerHTML = `<div class="pmv-cards">
      <div class="pmv-card"><small>${esc(s.ticker)}・現在株価</small><strong id="pmv-price">${p === null ? '取得失敗' : usd(p)}</strong>
        <span>${s.ownPrice ? '手入力' : q ? esc(q.source) + '<br>' + time(q.asOf) : '「基準の値」で株価を手入力できます'}</span>
        <span>${esc(s.data.name)}</span></div>${cards}</div>
      ${c.base.fiscalYear ? `<p class="pm-muted pm-small">「必要な売上成長率」は、そのシナリオの利益率とPERで現在株価を説明するのに必要な、${c.base.fiscalYear}年度からの年平均です。</p>` : ''}
      ${notes.length ? `<ul class="pm-callout pm-small pmv-notes" data-warn="true">${notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}`;
  }

  const around = (v, list, d) => list.map(k => (k === 1 ? v : Number((v * k).toFixed(d))));
  const PER_STEPS = [0.5, 0.75, 1, 1.25, 1.5], EPS_STEPS = [0.7, 0.85, 1, 1.15, 1.3];

  function matrix(c) {
    const title = '感応度表（EPS×PER）', b = c.scenarios.base;
    if (!b.result.price) return card(title, `<p class="pm-muted">${esc(b.result.reason)}</p>`, true);
    const eps = around(b.result.eps, EPS_STEPS, 4), pers = around(b.per.value, PER_STEPS, 1);
    const rows = V.epsPerMatrix(eps, pers, price()).map((r, i) => row([times(pers[i]), ...r.map((x, j) =>
      `<span class="${i === 2 && j === 2 ? 'pmv-here' : ''}">${usd(x.price)}<br><small class="${cls(x.upside)}">${pct(x.upside, 0)}</small></span>`)]));
    return card(title, `<p class="pm-muted pm-small">中央がBase。列は${b.epsYear}年度のEPS、行はPER。下段は現在株価からの上昇余地。</p>`
      + table(title, ['PER', ...eps.map((e, i) => `${usd(e)}<br><small>${pct(EPS_STEPS[i] - 1, 0)}</small>`)], rows), true);
  }

  function reverse(c) {
    const title = '逆算：その株価に必要な業績', b = c.scenarios.base, p = price();
    const targets = [...(p ? [['現在株価を維持', p], ['+20%', p * 1.2], ['+50%', p * 1.5], ['+100%', p * 2]] : []), ...(s.target ? [['任意の株価', s.target]] : [])];
    if (!targets.length) return card(title, '<p class="pm-muted">株価が未取得です。</p>', true);
    const pers = b.per.value ? around(b.per.value, PER_STEPS, 1) : [15, 25, 40, 60, 100];
    const need = (t, per) => V.requiredFor({ ...b.reverse, targetPrice: t, per });
    const growth = targets.map(([name, t]) => row([`${name}<br><small>${usd(t)}</small>`, ...pers.map(x => pct(need(t, x).growth))]));
    const mid = pers[2], parts = targets.map(([name, t]) => {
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
      line('ntm', null, `${tag('consensus')} 未取得`)]));
  }

  function models(c) {
    const title = '売上の機械的外挿（参考）';
    if (c.ext.reason) return card(title, `<p class="pm-muted">${esc(c.ext.reason)}</p>`);
    const rows = Object.entries(V.MODELS).map(([k, name]) => {
      const m = c.ext.models[k];
      return row([`${k} ${name}${k === 'F' ? `（×${c.ext.keep}）` : ''}`, pct(m.growth), big(m.revenue),
        esc(m.reason ?? m.warning ?? (k === 'B' ? '初期値に使用（過去検証の誤差が最小）' : ''))]);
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
    const scenario = key => `<fieldset class="pmv-scenario" data-scenario="${key}"><legend>${NAMES[key]}</legend>
      ${need.map(fy => `<h4>${fy}年度 ${tag(s.isSaved || s.dirty ? 'own' : 'model')}</h4><div class="pmv-fields">
        ${yearFields(`scenarios.${key}.years.${set.scenarios[key].years.findIndex(y => y.fiscalYear === fy)}`, set.calculationMode)}</div>`).join('')}
      <h4>評価時点のPER ${tag('own')}</h4><div class="pmv-fields">${number('PER（倍）', `scenarios.${key}.forwardPer`, 1)}
        <label class="pmv-wide">PERの根拠（PERを入力したら必須）<textarea rows="2" maxlength="500" data-path="scenarios.${key}.reason">${esc(set.scenarios[key].reason)}</textarea></label></div></fieldset>`;
    $('pmv-scenarios').innerHTML = Object.keys(NAMES).filter(k => set.scenarios[k]).map(scenario).join('');
  }

  function renderInputs() {
    const f = M.facts(s.data, s.settings), set = s.settings, b = f.base;
    const first = b.fiscalYear ?? set.fiscalYear - 1, choices = [...new Set([first, first + 1, first + 2, first + 3, set.fiscalYear])].sort();
    const guided = set.base.guidance?.afterQuarter === f.latest.end ? set.base.guidance.revenue / 1e6 : '';
    const burden = V.impliedBurden(f.ttm.operatingMargin, f.ttm.netMargin);
    $('pmv-inputs').innerHTML = card('前提の入力', `
      <div class="pm-form">
        ${select('計算モード', 'calculationMode', [['simple', '簡易：純利益率から計算'], ['detailed', '詳細：営業利益・税から計算']])}
        ${select('評価する年度末', 'fiscalYear', choices.map(y => [y, y + '年度末']))}
        ${select('PERの定義', 'perBasis', [['evalNextFy', '翌年度のEPS基準（Forward）'], ['evalTtm', '評価年度のEPS基準（TTM）']])}
        ${number('共通圧縮 %（PER未入力のとき）', 'compression', 0.01)}
        <label>逆算する任意の株価（ドル）<input type="number" min="0" step="any" id="pmv-target" value="${s.target ?? ''}"></label>
      </div>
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
    else if (el.id === 'pmv-guidance') {
      s.settings.base.guidance = Number(el.value) > 0 ? { afterQuarter: s.data.latest.end, revenue: Number(el.value) * 1e6 } : null;
      s.dirty = true;
    } else if (path) {
      const keys = path.split('.'), last = keys.pop(), target = keys.length ? at(keys.join('.')) : s.settings;
      const value = !el.dataset.scale ? (last === 'fiscalYear' ? Number(el.value) : el.value)
        : el.value === '' ? null : Number((Number(el.value) * Number(el.dataset.scale)).toPrecision(12));
      if (target[last] !== value) s.dirty = true;
      target[last] = value;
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

  // ── Save and history ────────────────────────────────────────────────────

  function renderSave(message = '') {
    const result = o => (fin(o?.theoreticalPrice) ? usd(o.theoreticalPrice) : fin(o?.eps) ? 'EPS ' + usd(o.eps) : '—');
    const rows = s.history.map((h, i) => row([time(h.createdAt), esc(h.reason), h.inputs.calculationMode === 'simple' ? '簡易' : '詳細',
      ...['bear', 'base', 'bull'].map(k => result(h.outputs[k])), esc(h.source.periodEnd),
      `<button type="button" class="btn btn-ghost btn-sm" data-restore="${i}">前提を読み込む</button>`]));
    $('pmv-save').innerHTML = `<h3>保存と分析履歴</h3>
      <p class="pm-muted pm-small">前提と結果に加えて、計算に使った決算の値と提出番号を残します。履歴は変更・削除できません。株価と、株価から計算した値（上昇余地、共通圧縮の理論株価）は保存しません。</p>
      <div class="pm-form"><label>分析の根拠・メモ<input id="pmv-reason" maxlength="500" placeholder="例：第3四半期の決算を反映"></label>
        <div><button type="button" class="btn btn-primary" id="pmv-store"${s.revision === null ? ' disabled' : ''}>保存して履歴に残す</button></div></div>
      <p class="pm-callout pm-small" id="pmv-save-status" role="status"${message || s.saveError ? '' : ' hidden'}>${esc(message || s.saveError)}</p>
      ${rows.length ? table('分析履歴', ['日時', '根拠', 'モード', 'Bear', 'Base', 'Bull', '決算期', '操作'], rows) : '<p class="pm-muted pm-small">履歴はまだありません。</p>'}`;
  }

  async function store() {
    const mine = s, reason = $('pmv-reason').value.trim();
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
    mine.isSaved = true;
    mine.dirty = JSON.stringify(mine.settings) !== JSON.stringify(payload);   // edited while saving
    if (s === mine) { renderSave('保存しました。'); renderResults(); }
    return undefined;
  }

  function click(event) {
    const b = event.target.closest('button');
    if (!b) return;
    if (b.id === 'pmv-store') { store(); return; }
    if (b.dataset.guidance) s.settings.base.guidance = { afterQuarter: s.data.latest.end, revenue: Number(b.dataset.guidance) * 1e6 };
    else if (b.dataset.restore) {
      if (s.dirty && !root.confirm('未保存の変更を破棄して、この履歴の前提を読み込みますか？')) return;
      s.settings = M.clone(s.history[b.dataset.restore].inputs);
    } else if (b.id === 'pmv-super') {
      if (s.settings.scenarios.superBull) delete s.settings.scenarios.superBull;
      else s.settings.scenarios.superBull = M.clone(s.settings.scenarios.bull);
    } else return;
    s.dirty = true;
    renderInputs();
    renderResults();
  }

  function init() {
    $('pmv-form').addEventListener('submit', open);
    $('pmv-ticker').addEventListener('focus', () => {
      $('pmv-tickers').innerHTML = root.PMApi.knownTickers().map(t => `<option value="${esc(t)}"></option>`).join('');
    });
    for (const type of ['input', 'change']) $('pmv-inputs').addEventListener(type, change);
    $('pmv-body').addEventListener('click', click);
    root.addEventListener('beforeunload', e => { if (s?.dirty) e.preventDefault(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})(globalThis);
