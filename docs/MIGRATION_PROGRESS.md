# Firebase移行 進捗記録（MIGRATION_PROGRESS）

次のセッションはまずこのファイルと`docs/MIGRATION_AUDIT.md`を読むこと。

- Firebaseプロジェクト: Finance Base `finance-base-edcc7`（Sparkプラン、2026-11-23時点）
- 作業ブランチ: 新しい作業ごとに`main`から作成。PR #16（基盤）・PR #18（Phase 2-3）はmainへsquashマージ済み
- 旧サイト（移行完了まで維持）: GitHub Pages `portfolio_manager.html`／Netlify `masya-stock-analyzer`
- Stock Analyzer最新ソース: `C:\Users\defaultuser0\Documents\masya_app\`（git管理外。読み取り専用で参照）

## フェーズ状況

| Phase | 内容 | 状態 |
|---|---|---|
| 0 | 監査 | ✅ 完了（2026-11-23）`docs/MIGRATION_AUDIT.md` |
| 1 | Firebase初期構築・認証・Firestore・同期 | 🟢 保存・別ブラウザー復元を実機確認。Hostingプレビュー未実施 |
| 2 | Functions移行（analyze/screener/chart） | 🟢 修正版の財務計算・スコア・株価推定。Functions 5本を東京に本番デプロイ済（2026-11-24） |
| 3 | 画面統合 | 🟢 10項目ナビ・個別企業分析・スクリーナー・チャート・市場データ自前API・最新ライブラリ（本番公開済） |
| 4 | 既存機能保護（リバランス・ピラミッディング） | 🟡 既存テストで保護中。弾(A/B/C)の同期が未対応 |
| 5 | セキュリティ・費用 | 🟡 Blaze化済（2026-11-24 オーナー操作）。予算アラートの設定確認待ち |
| 6 | CI/CD | 🟡 プレビュー/本番ワークフローと承認ゲート作成済。デプロイ用SA（本人操作）待ち |
| 7 | 総合検証 | 🟡 自動検証は完了（`docs/VERIFICATION_PHASE7.md`）。オーナーの実機確認4項目が残り |
| 8 | 本番切替 | 🟡 統合版を本番公開（2026-11-24、PER/PSR追加版も反映済）。旧サイトは維持。停止は最終工程で要承認 |

## 2026-11-23 セッション1 の実施内容

1. リポジトリをクローンし、PR #16を監査（`docs/MIGRATION_AUDIT.md`）。
2. **Firestoreルールを許可UID方式に変更**: `/allowlist/{uid}`（`enabled: true`）に登録されたGoogleアカウントだけが、自分の`users/{uid}/...`を読み書きできる。allowlist自体はクライアントから書込・一覧不可。
3. 上書き前のクラウド側バックアップ`users/{uid}/backups/{id}`（追記専用・削除不可）を追加。
4. **ルールのEmulatorテスト12件**（`tests/emulator/firestore-rules.test.mjs`、`npm run test:rules`）。demo-プロジェクトなので実Firebaseに触れない。
5. 同期クライアント（`app/firebase-cloud.mjs`）を8手順に補強: 自動JSONバックアップ、保存状態の検査、サーバー再読込、差分表示、明示的な採用選択、サーバー側バックアップ、リビジョン照合トランザクション、保存後の一致照合。ログイン時にUIDと許可状態を表示。
6. Functions: 許可UID判定（Firestore allowlist、60秒キャッシュ）、`verifyIdToken(…, checkRevoked=true)`、個人データを含まない構造化ログ（API名・ステータス・処理時間・エラー分類）を追加（`functions/src/auth.js`）。chartはSEC連絡先未設定でも停止しないよう分離。
7. CIにJava 21＋Firestoreルールテストを追加。

## テスト結果（2026-11-23、ローカル Windows）

| テスト | 結果 |
|---|---|
| `npm test`（node:test） | 60/60 成功 |
| `npm run test:rules`（Firestore Emulator） | 12/12 成功 |
| `npx playwright test --workers=1` | 26成功・12スキップ（端末別）・0失敗 |

注: Windowsローカルでは並列実行時に`python3 -m http.server`が接続拒否を起こすことがある（CI=Linuxでは発生しない）。EmulatorはWindowsで`JAVA_TOOL_OPTIONS=-Djdk.net.unixdomain.tmpdir=C:/Users/<user>/.uds`が必要な場合がある。

## Firebase実環境の状態（2026-11-23 確認、CLIはFinance Baseのオーナーである本人の個人Googleアカウント）

- Firebase CLI: このディレクトリは`firebase login:use <個人アカウント>`で本人の個人アカウントに固定（会社アカウントは別プロジェクト用）
- Webアプリ: 「Finance Base Web」`1:472264087274:web:af5ac46e3e19c34f466993` 登録済み → `app/firebase-config.js`に実値を反映
- Hosting: サイト`finance-base-edcc7`（https://finance-base-edcc7.web.app）存在。未デプロイ
- Firestore: ✅ 2026-11-23 ユーザー承認のうえ作成。`(default)`／Native／Standard／**asia-northeast1**。`firestore.rules`をデプロイ済み
  - 実機確認: 未認証の読み取り（users/allowlist/任意パス）と未認証のallowlist書き込みはすべてHTTP 403
  - 削除保護: ✅ 有効（2026-11-23 ユーザー承認）
- Authentication: ✅ Googleプロバイダー有効（ユーザーがConsoleで設定）
- 許可UID: ✅ 本人（Googleログイン、2026-11-23）を`allowlist`に登録。登録・無効化は`node scripts/allowlist-uid.mjs <uid> [--disable]`（CLIログイン必須、Auth上のGoogleユーザーであることを検証してから書込）
- gcloud: 個人アカウント未ログイン（予算アラート設定時に必要）
- ローカル確認: SDKが実プロジェクトに接続し「未ログイン」表示、コンソールエラーなし

## 実機検証（本番Firestore、localhost:4173、2026-11-23）

| 項目 | 結果 |
|---|---|
| 許可UID前のログイン | 「まだ許可されていません」と表示、保存ボタン無効 ✅ |
| 未認証REST（読取・allowlist書込） | すべて403 ✅ |
| 初回保存（Chrome通常、22ロット） | 自動JSONバックアップ→保存→再読込照合一致、リビジョン1（11:27:01 JST） ✅ サーバー側でも確認 |
| 別ブラウザー復元（Chromeシークレット＝別PC相当、0件から） | 差分「保有ロット 0 → 22 件」表示→承認で22件復元 ✅ |
| 同時更新の競合検知 | Emulatorテストで検証済。本番では余計なリビジョンを作らないため未実施 |

気付いた点:
- 取込後も同期欄の表示が「差分確認ダイアログを開きました」のまま（承認後の文言更新が必要）
- 自動バックアップのファイル名が旧名`portfolio-manager-v2.3.json`（日付入りに変更予定）
- 取込データは参考データのため全22ロットが「口座未確認」、現金0。`MOD`は原価¥0（要確認）

## CI/CD（2026-11-23 セッション1後半）

- プレビューチャネル`preview`へCLIから手動デプロイ: https://finance-base-edcc7--preview-es1ecisz.web.app （30日失効）。ソース類（rules/package.json）は404、本番URLは未公開(404)のまま。チャネルドメインはAuthの承認済みドメインに自動登録されていた（`scripts/auth-domains.mjs`で確認）
- `verify.yml`に`preview`ジョブ（テスト成功後・同一リポジトリのみ・固定チャネル）
- `firebase-production.yml`: 手動実行＋`DEPLOY`入力＋`main`限定＋GitHub環境`production`（必須レビュアー taka-invest、`main`ブランチのみ）
- 手順・ロールバック: `docs/DEPLOYMENT.md`
- デプロイ用サービスアカウント作成はClaude Codeの安全設定でブロック → 本人が`firebase init hosting:github`で作成する
- 同期UX修正: クラウド取込承認後の表示、バックアップファイル名を`portfolio-manager-backup-YYYYMMDDHHmm.json`に

## 本番公開（Portfolio Managerのみ）2026-11-23 12:00頃 JST

- ユーザーの明示的承認（「本番公開してよい」）を受けてCLIから`firebase deploy --only hosting`
- デプロイ元: `feature/firebase-foundation-phase1` @ `9cb5954`（PR #16は未マージ。マージ後は本番ワークフロー経由に移行）
- 事前テスト: 単体62／ルール12／Playwright 26成功・12スキップ
- 本番 https://finance-base-edcc7.web.app : アプリ・app/*・research/library.html は200、firestore.rules / firebase.json / package.json / functions / tests / .github / docs / .firebaserc は404。X-Frame-Options DENY・nosniff・HTMLはno-store
- 画面: SDKが接続し「未ログイン」表示。コンソールエラーは既存の第三者CORSプロキシ（allorigins等、Fear&Greed取得）由来のみ → Phase 2で自前Functionsに置換
- **本番実機確認（ユーザー、11:53 JST）**: 本番URLでGoogleログイン→許可UIDでFirestore読込→差分「0 → 22件」→承認→保有資産に22件表示 ✅
- ロールバック: Console → Hosting → リリース履歴、または`docs/DEPLOYMENT.md`
- GitHub Pages / Netlify は維持（停止は最終工程で別途承認）

## Phase 2 進捗（2026-11-24 セッション2）

- 引継ぎ先は変更なし（オーナー判断で引き続きClaudeが担当）。リモートの`bed63ce`（USD/JPY手入力フォールバック、オーナーpush）を取込。段階買付のA/B/C・PLTR30%ロジックは不変であることを確認
- **最新版Stock Analyzerを移植**（`Documents\masya_app
etlifyunctions` 2026-09-17版）→ `functions/src/legacy/`: analyze / screener / chart / sec-8k-guidance。全上流通信を`sec-gateway.js`経由に置換（`contact@example.com`直書きを除去）。`eps-revisions.js`（Finvizスクレイピング）は参照用に保存し**非公開**
- スクリーナーのnullクラッシュ（opMargin等の`toFixed`）を`Number.isFinite`判定で修正
- `sec-gateway.js`強化: 429/502/503でRetry-After尊重＋指数バックオフ（最大2回）、LRU上限40件、`getText`（SEC HTML）、Yahooは旧版同等のブラウザUA（旧アプリとの数値比較用。代替データ源の検討は継続）
- **修正版財務層** `functions/src/sec/financials.js`: 期間単位の重複除去（最新提出優先＝修正報告・後年比較表示を反映）、YTD差分による四半期導出（Q4＝通期−9M、CF四半期）、9M欠損時はQ4＝FY−(Q1+Q2+Q3)、期末日一致のYoY/TTM、FCF＝営業CF−設備投資、希薄化後EPS（差分導出しない）、Rule of 40（TTM成長＋TTM FCFマージン）と旧定義の併記、営業レバレッジ（TTM）、成長加速度。欠損はnull
- `functions/src/sec/company.js` ＋ `financialsApi`（認証ゲート経由）。応答に出典URL・取得時刻・通貨・`status: verification-pending`
- テスト: 単体74件成功（合成companyfactsで手計算値と照合、旧エンジンの位置ずれ欠陥の再現、ゲートウェイのリトライ/UA/LRU、移植コードの直接通信禁止）

### SEC実データ検証（2026-11-24）
- SEC連絡先はオーナー承認のもと個人メールを使用。`functions/.env`（gitignore）にのみ保存し、リポジトリには書かない
- `scripts/fetch-sec-fixtures.mjs`でPLTR/APP/NVDAのcompanyfactsを取得し、使用タグだけに絞った版を`tests/fixtures/sec/`に保存（SECの公開データ）
- 結果は`docs/FINANCIAL_VERIFICATION.md`。元データ（四半期の売上・営業利益率）は旧版と全件一致。差異は旧版の欠陥のみ（前年比の比較相手が15か月前にずれる：PLTR 130.5%→95.9%、NVDA 118.4%→105.9%。通期の重複：APPの前年比16.4%→70.0%）
- 実データで見つかった問題を修正：TTMのEPSが常に欠損になる（会計年度末は通期EPS、Q4は近似値として算出）、NVDA 2010年の期末日1日違いの重複
- APPは2025年以降、設備投資をXBRLで開示していない → FCFは欠損のまま（0にしない）
- テスト：単体80件成功（実データのフィクスチャテスト6件を含む）

### スコア・株価推定の載せ替えと結合テスト（2026-11-24）
- `functions/src/sec/scoring.js`：マシャ式（原価率5段階・総合スコア・投資判断・撤退シグナル・10年後3価格）を修正版のデータに載せ替え。配点・閾値は不変。欠損は0扱いせず`missing`に列挙。赤字企業には目標利益率を当てはめない。希薄化版の株価を併記。修正再表示がある企業は同じ基準の期間でCAGRを計算。前提と警告を出力
- `financials.js`：原価率（四半期・TTM）、四半期の営業レバレッジ、TTM営業利益率、自己資本・現金・長期債務（直近の値）、表紙の発行済株式数、希薄化後株数の推移、修正再表示の検出
- `company.js`：`financialsApi`の応答に`evaluation`と`quote`（Yahoo v8、出典・時刻付き。取れなければnull）を追加
- ゲートウェイ：一時的なネットワーク障害（DNS EAI_AGAIN等）も再試行するよう修正（実通信で発生したため）
- 認証ゲート：署名なしトークンはFunctions Emulator内でだけ受け付ける（本番は署名必須のまま。テスト済み）
- **Emulator結合テスト**（`npm run test:api`、auth+firestore+functions）：トークンなし・不正→401、許可リスト外のGoogleユーザー→3つのAPIすべてで403、Google以外のログイン→403、許可ユーザー→不正入力400・PLTRは200（SECの実データ・出典付き）。CIでは連絡先がないため503になるのを正しい動作として検証。構造化ログにUID・保有情報が出ないことも確認
- `functions/package-lock.json`を追加。CI（verify・production）に`test:api`を追加
- テスト：単体88件・ルール12件・API結合4件すべて成功

### 次（Phase 2残り）
1. ~~SEC実データ照合~~ ✅ ／ ~~旧版との差分表~~ ✅（`docs/FINANCIAL_VERIFICATION.md`）
3. ~~Emulator結合テスト~~ ✅ ／ ~~スコア・株価推定の載せ替え~~ ✅
4. Cloud Functionsの本番デプロイ（**Blazeプランへの変更と予算アラートの承認が必要**）
5. Phase 3：画面統合（個別企業分析・スクリーナー・チャート画面をPortfolio Managerに組み込む）

## Phase 3 着手（2026-11-24）：個別企業分析画面
- サイドバーに「個別企業分析」（`#analysis`）を追加。`app/analysis.js`は読み取り専用で、保有株数・現金・計画・取引は変更しない
- 銘柄の候補は、保有・目標配分・ウォッチリスト・企業評価の銘柄を一元化して表示（画面ごとに別管理しない）
- `/api/financials`をIDトークン付きで呼ぶ。状態を区別して表示：未ログイン／許可なし(403)／API未公開（Hostingの404ページ＝Functions未デプロイ）／SEC連絡先未設定(503)／上流の失敗(5xx)／通信エラー
- 表示：検証中バナー（売買判断に使わない旨）、スコア・判定・撤退シグナル、TTM指標、四半期8期（算出したQ4に「※算出」）、10年後モデル（前提は日本語ラベル・警告付き）、判定の内訳、指標の定義、出典（SECのURL・取得時刻・株価の取得元）。外部の文字列はすべてエスケープ
- **本番の`firebase.json`には`/api`の転送を入れない**（Functions未デプロイのままHostingを更新しても壊れないように）。Emulator専用の`firebase.emulator.json`に`/api/*`の転送を記載。`npm run dev:emulators`でHosting:5000＋Auth＋Firestore＋Functions（demoプロジェクト）が起動し、クライアントは:5000のときだけEmulatorに接続
- Functions：上流の失敗をエラー種別・コード・上流ステータスだけでログ出力（URL・UID・保有は出さない）
- テスト：Playwright（PC・スマホ）に5ケース（候補の一元化、未ログイン、API未公開、403/503、PLTRの実データ表示・XSSエスケープ・ポートフォリオ不変・横スクロールなし）。単体89件・ブラウザー36件成功
- CI修正：SEC連絡先がないCI環境で、不正な入力にも503を返していた → 入力の検証を連絡先チェックより先に実行（連絡先あり・なしの両方でAPI結合テスト4件成功、PR #18のCI成功）
- **Emulatorでの通し確認**：Hosting `/api/financials` → Functions（認証・許可UID）→ SEC実データ → 画面に表示（NVDA：スコア75・強い買い・継続保有、四半期8期、出典表示）。ブラウザーペインではGoogleログインのポップアップが開かないため、Emulatorで発行したGoogleユーザーのIDトークンで代替した（本番のポップアップログインは確認済み）

## Phase 3：銘柄スクリーナー・株価チャート（2026-11-24）
- `functions/src/sec/screen.js`：旧スクリーナーの参入シグナル（赤字→黒字+40、RoF40 40/60/80突破+30/+25/+30、営業利益率+5pt以上+20、成長加速+10pt以上+15、新高値×1.5、連続×0.25）とフェーズ判定（phase1/2/3/金融）を**そのまま**修正版データに適用。旧版は前四半期が欠損でも「転換」シグナルを出していた → 欠損時は出さない。行ごとにマシャ点・撤退シグナル・株価を付与。銘柄ごとの失敗は他銘柄に波及しない
- `functions/src/sec/chart.js`：Yahoo chart（非公式）の終値を正規化（調整後終値を優先、欠損点は除外、期間1y/5y/10yのみ許可）。出典・取得時刻・調整有無を返す
- `screenerApi`（POST、10銘柄まで、`{mode:'getpool'}`で旧候補プール）・`chartApi`（GET ticker・range）を修正版に切替（旧`legacy/screener.js`・`chart.js`のハンドラーは使わない）
- 画面：`#screener`（入力検証・保有/目標/ウォッチリストから自動入力・列ソート・行クリックで個別企業分析へ・CSV）、`#chart`（アクセシブルなインラインSVG。表示幅で描画しスマホでも文字が読める）。共通のAPI呼び出し・エラー分類・銘柄の一元化を`app/api.js`に集約
- テスト：単体95件、ブラウザー42件成功・12件スキップ（PC・スマホ）、API結合5件（スクリーナー・チャートの入力制限を追加）
- **Emulatorでの通し確認（実データ）**：スクリーナー PLTR/NVDA/APP/AVGO/CRDO → 全行表示（例：PLTR 前年比95.9%・フェーズ3・85点）。チャート NVDA 5年週足262点。CRDOは撤退ルールにより「撤退検討」（前年比4期連続減速 273%→115%、営業利益率 36.8%→25.2%、RoF40 238→140）。高成長からの減速でも発火する旧ルールどおりの結果

## Phase 3 仕上げ（2026-11-24）
- **サイドバーを10項目構成に**：PORTFOLIO（ダッシュボード／ポートフォリオ／売買・リバランス）・RESEARCH（個別企業分析／投資仮説・企業評価／銘柄スクリーナー／市場分析／株価チャート／投資指標ライブラリ）・RECORDS（取引履歴・投資ジャーナル）＋設定・データ管理。既存の「企業評価」（投資仮説・シナリオ）は削除せず「投資仮説・企業評価」として残した。投資リサーチ画面の古い注意書き（分析画面は公開しない）を新画面へのリンクに更新
- **市場データの自前API化**：`/api/market`（`functions/src/sec/market.js`）でVIX・VXN・^GSPC・テクニカル用の株価・CNN Fear & Greedをサーバー側で取得（記号・期間の許可リスト、Yahoo互換の最小形に整形、出典付き）。画面は`app/market-data.js`経由で**自前API優先**。Functions未公開の間だけ旧中継（allorigins/corsproxy/codetabs）にフォールバックし、画面に「第三者の中継サービス経由」と表示。**保有銘柄のテクニカル取得は未ログイン時に中継へ送らない**。なお`fetchAllTechnicals`はどこからも呼ばれていない（既存の未使用コード）
- ログイン状態の復元待ち：`PMCloud.idToken`は`auth.authStateReady()`後にトークンを返し、`PMCloudReady`でページ読込直後のAPI呼び出しも待つ（以前は読込直後に「未ログイン」と判定されていた）。`firebase-cloud.mjs`は同期パネルのないページ（ライブラリ）でも`PMCloud`を提供
- **投資指標ライブラリを最新版（84KB）に差し替え**：殿堂入りシグナル検証とT1レーダーの旧Netlify呼び出しを、`/api/financials`（修正版四半期→旧項目名に変換）と`/api/market`（月次10年）に置換。Functionsの同時実行数1に合わせて順番に呼ぶ。戻るリンクをPortfolio Managerへ
- テスト：単体97件、ブラウザー50件成功・12件スキップ（市場データ3件・ライブラリ1件を追加）、API結合5件
- **Emulatorで実データ確認**：市場分析 VIX 26.6／VXN 36.3／Fear & Greed 17（Extreme Fear）を自前API経由で表示、ライブラリの殿堂入り検証 NVDA・PLTR（T1/T3シグナルとその後リターン）。途中でローカルDNSの一時障害（EAI_AGAIN）が出たが、分類ログで原因を特定でき、再実行で成功

## Cloud Functions 本番デプロイ（2026-11-24、オーナー承認済）
- オーナーがBlazeプランに変更。課金有効を確認（予算アラートはAPIで読めず、画面での確認待ち）
- `firebase deploy --only functions`（ブランチ`feature/phase2-stock-analyzer`の`ecd05aa`）：analyzeApi / financialsApi / screenerApi / chartApi / marketApi を **asia-northeast1** に作成。Node.js 22、第2世代
- 本番の設定を読み取りで確認：全関数 最大インスタンス1・同時実行1・512MiB・1vCPU・タイムアウト180秒・最小インスタンス0。環境変数`SEC_USER_AGENT`は設定済み（値はリポジトリに含めない）
- コンテナイメージの自動削除ポリシー：3日（Artifact Registry `gcf-artifacts`、asia-northeast1）
- 本番での拒否確認：トークンなし・不正トークン・署名なし（Emulator形式）トークンはすべて401。CORSヘッダーなし、`Cache-Control: private, no-store`。Cloud Loggingには`api/status/durationMs/errorClass`のみ記録（UID・トークン・保有なし）
- 本番の`firebase.json`に`/api/*`→各関数（東京）の転送を追加（**Hostingへの反映は未実施**。PR #18のマージと本番公開の承認後）

## 本番公開 Phase 2-3（2026-11-24、オーナー承認「公開してよい」）
- PR #18をmainへsquashマージ（`410012d`）。mainの内容は検証済みブランチ`1172d5b`と同一
- mainで全テスト：単体97／ルール12／API結合5／ブラウザー50成功・12スキップ
- `firebase deploy --only hosting`（main `410012d`）
- 本番確認：app/*・research/library.html は200、firebase.json・firestore.rules・functions・tests・docs・`functions/.env`は404。`/api/financials|chart|market|analyze|screener`は同一オリジンの転送でFunctionsに届き、未ログインは401。画面：サイドバー10項目・新画面のモジュール読込・Firebase接続OK、コンソールエラー0件
- **オーナーの本番実機確認（2026-11-24）**：本番URLでGoogleログイン→個別企業分析（NVDA）が表示されることを確認 ✅
- 残り：予算アラートの設定確認、Phase 7 総合検証、Phase 8 旧サイト停止（要承認）
- ロールバック：Console → Hosting → リリース履歴（直前版は`9cb5954`相当のPortfolio Managerのみの版）

## 本番反映 Phase 7（2026-11-24、オーナー承認「反映してよい」）
- PR #20をmainへsquashマージ（`0531f60`）。mainで単体98／ルール12／API結合5／ブラウザー54成功・12スキップ
- Functions 5本を再デプロイ（`--force`、上限設定は不変を確認：最大1・同時1・512MiB・180秒）→ Hosting公開
- 本番スモーク 42/42 合格。本番の`app/analysis.js`にPER/PSR表示を確認
- **オーナーの本番実機確認**：個別企業分析にPER（TTM）・PSR（TTM）が表示されることを確認 ✅

## Phase 8 着手と画面の見直し（2026-11-24）
- オーナー確認：本番でログアウトできた ✅
- 依存調査：公開ファイル・Functionsに`netlify`/`github.io`への参照なし。GitHub Pagesはmainのルートを公開（mainにマージすると旧URLも更新される）。Netlifyは`Documents\masya_app`の`deploy.bat`でデプロイ、CLIログイン済み
- **旧URL（taka-invest.github.io）での移行案内**：`app/legacy-notice.js`。自動転送はしない（旧URLのブラウザー保存データをJSONで書き出す必要があるため）。テスト（Playwrightで旧ホストを再現）あり
- **Netlify用の移行案内**：`Documents\masya_app_cutover`（`masya_app`のコピー、元フォルダーは不変）に案内バーと「ウォッチリストをコピー」ボタンを追加。**デプロイは保留**（新画面にオーナーが納得してから）
- **オーナーの要望により画面を見直し**：旧Stock Analyzerの紺のダークテーマと、チャートタブの見やすさを再現
  - ダークテーマを紺系（#1a1a2e → #16213e → #0f3460 のグラデーション、アクセント #6366f1）に変更
  - 個別企業分析を「ヘッダーカード（銘柄・最新10-Q・Phase・株価・時価総額・判定）＋ サマリー／チャート／投資判断／財務諸表」の4タブに
  - チャートタブ：TradingView Lightweight Charts 4.2.0（必要時にunpkgから読込、読めなければ簡易SVG）で週足ローソク足・出来高・MA9週・SECシグナルのマーカー ＋ 12四半期トレンド表（YoY加速↑↓・QoQ・原価率・OpM(ΔQoQ)・YoY変化・OpLev・RoF40旧定義・R40 TTM・営業利益・EPS(Δ)・Score）とスパークライン
  - API追加：四半期の提出日・様式、四半期ごとのシグナル点、フェーズ、株価のOHLC・出来高、通期の自社株買い・株式発行
  - CSSとmjsにも`Cache-Control: no-cache`（古いCSSが残って画面が崩れる問題をEmulatorで発見）。本番スモークに検査を追加
- テスト：単体100件、API結合5件、ブラウザー60件成功・12スキップ。Emulatorで実データ（NVDA週足262本）を表示確認

## 本番反映 画面の見直し（2026-11-24、オーナー承認「反映してよい」）
- PR #21をmainへsquashマージ（`a3907b7`）。mainで単体100／ルール12／API結合5／ブラウザー60成功・12スキップ（API結合で1回、実SEC通信のケースがローカルDNS障害で失敗→再実行で成功。テストに1回再試行を追加）
- Functions 5本再デプロイ（上限設定は不変を確認）→ Hosting公開
- 本番スモーク 45/45（CSS/JS/MJSのキャッシュ制御を含む）。本番に紺テーマと新しい分析画面が配信されていることを確認
- GitHub Pagesもmain `a3907b7`で再構築され、旧URLに移行案内（新URLへのリンク）が表示されることを確認
- Netlifyの移行案内（`Documents\masya_app_cutover`）は未デプロイ。オーナーが新画面に納得した後に、Phase 8の最終工程として承認を得て実施

## 旧Stock Analyzer画面の無改変移植（2026-11-24、オーナー要望）
- オーナー判断：「画面は旧版、数値は修正版」。Phase 3で作り直した分析・スクリーナー画面（`app/analysis.js`・`app/screener.js`）は廃止
- `research/index.html`・`research/screener.html`：`Documents\masya_app`の旧ページを**そのまま**移植。差分は、先頭に3行の読込（firebase-config・legacy-shim・firebase-cloud）と、Netlify前提のルートリンク4か所の相対化のみ（diffで10行）
- `app/legacy-shim.js`：旧ページの`/.netlify/functions/*`呼び出しを、ログイン付きの自前APIへ振り替え（analyze→/api/analyze、chart→/api/market 週足5年OHLCV、screener→/api/screener を旧項目名に変換、eps-revisions・8-Kは「データなし」）。未ログイン時はバナー表示
- **旧エンジン（`functions/src/legacy/analyze.js`）は出力の形をそのまま**、データ抽出部分だけを`functions/src/sec/legacy-adapter.js`（修正版：第4四半期補完・最新提出優先・期末日照合のYoY/QoQ・通期の重複除去）に置換。シグナル・スコア・評価の旧ロジックは不変。明示的な修正は2点（成長率欠損を0%扱いしない、2021年高値のため株価履歴を10年に）
- 実データ比較（旧Netlify→移植版）：前年比 PLTR 130.5→95.9%、NVDA 118.4→105.9%、APP 73.6→55.5%、APP通期成長率 16.4→70.0%、PLTRの2021年高値 21.4→45ドル
- Portfolio Managerの「個別企業分析」「銘柄スクリーナー」は、移植した旧ページを埋め込み（ルートを開いたときに読込、新しいタブでも開ける）
- Emulatorのポートを TripCraft と重ならない番号に変更（hosting 5100 / functions 5101 / firestore 8180・ws 9250 / auth 9199 / hub 4410 / logging 4510）。**この作業中、ポートが重なっていたためTripCraftのEmulatorにテスト用ユーザー1件と許可リスト1件を誤って書き込んだ**（メモリー上のみ・その後Emulatorは停止済みで残存なし）
- テスト：単体102・ルール12・API結合5・ブラウザー54成功（旧画面の振り替え・ログイン要求・埋め込みを追加）。Emulator実データでNVDAの旧画面（チャートタブ）を確認

## 本番反映 旧画面の移植（2026-11-24、オーナー承認「反映してよい」）
- PR #23をmainへマージ（`0d74171`）。mainで単体102／ルール12／API結合5／ブラウザー54成功・12スキップ
- Functions 5本再デプロイ（`--force`、上限設定は不変を確認：最大1・同時1・512MiB・180秒）→ Hosting公開
- 本番スモーク 46/46 合格。本番の`research/index.html`に`legacy-shim.js`、`portfolio_manager.html`に`pm-legacy-frame`が配信されていることを確認
- **オーナーの本番実機確認**：**埋め込みが表示されない不具合を発見**（個別企業分析・銘柄スクリーナーが旧Netlify画面と同じ見た目か）

## 本番反映 埋め込み拒否の修正（2026-11-24、オーナー承認「反映してよい」）
- 症状：本番の個別企業分析で「finance-base-edcc7.web.app で接続が拒否されました」。全HTMLに`X-Frame-Options: DENY`を付けていたため、同じサイト内のiframe埋め込みも拒否されていた。Hosting Emulatorはカスタムヘッダーを適用せず（mainの設定でも同じ）、ブラウザーテストはヘッダーのない簡易サーバーのため、検出できなかった
- 修正（PR #24、main `43f26fa`）：`research/*.html`は`SAMEORIGIN`＋`frame-ancestors 'self'`、`/`と`portfolio_manager.html`は`DENY`のまま。あわせて`/`が1時間キャッシュされていた問題（どのHTMLルールにも当たらず`max-age=3600`）をno-storeに
- 再発防止：設定の単体テスト`tests/hosting-headers.test.js`（mainの旧設定で失敗することを確認）、本番スモークに埋め込み可否と`/`のキャッシュを追加
- 検証：プレビューでスモーク50/50と埋め込み表示を確認 → CI（verify）合格 → Hostingのみ本番公開（Functionsは変更なし）→ 本番スモーク 50/50、本番で両画面の埋め込み読込を確認
- **オーナーの本番実機確認**：旧画面が本番で表示されることを確認 ✅

## Phase 8-1 Netlifyへの移行案内（2026-11-24、オーナー承認「公開してよい」）
- 公開元：`Documents\masya_app_cutover`（`masya_app`のコピー。差分は3ページ上部の案内バーと「ウォッチリストをコピー」ボタンのみ、元フォルダーは不変、`_batch_*`等の作業ファイルは含めない）
- 下書き公開で確認：3ページに案内バー、コピーボタン（未保存時の表示・保存時のコピー）、旧analyze関数200 → 本番公開（`masya-stock-analyzer.netlify.app`）
- 本番確認：3ページに案内バー、旧analyze関数200。旧サイトは停止していない（引き続き利用可）
- 戻し方：Netlify管理画面のDeploysで直前の公開を「Publish deploy」
- 残り：最終バックアップ（旧GitHub PagesのJSON書き出し・各PCのウォッチリスト）→ 旧サイト停止（要承認、削除はさらに別工程）

## Phase 8-2 旧サイトの停止（2026-11-26、オーナー承認「両方停止してよい」）
- 前提：オーナーが各PCのウォッチリスト引き継ぎと、旧GitHub Pages版のJSON書き出しを完了
- 旧URLへの参照を確認：Documents配下で記録・テスト以外に参照なし
- **Netlify（masya-stock-analyzer）**：`Documents\masya_app_closed`（index.htmlと`_redirects`のみ、Functionsなし）を下書きで確認後に本番公開。全ページが新URLへ301（`/`→`#analysis`、`/screener.html`→`#screener`、`/library.html`→`#research`）。旧Functions（analyze・chart等）は配信されなくなり、SEC・Yahooへの外部アクセスも停止
  - 戻し方：NetlifyのDeploysで「Phase8 migration notice」（2026-11-24）を「Publish deploy」
- **GitHub Pages（taka-invest.github.io/portfolio-manager）**：Pages設定をオフ。旧URLは404。リポジトリ・コードは不変。旧URLのブラウザー保存データは消えないが、開けなくなる
  - 戻し方：リポジトリ設定でPagesをオン（main・ルート）
- 停止後も新アプリの本番スモーク 50/50
- **削除はしていない**（Netlifyサイトの削除、`app/legacy-notice.js`等の旧URL向けコードの整理は、様子を見てから別工程で承認を得て実施）

## 全体調査と改善① 売買計算の安全性（2026-11-26、オーナー承認「反映してよい」）
- 全体調査（画面・計算・サーバー運用の3観点）で約30件の改善点を整理し、7つの作業単位に分けた。①から着手
- PR #25（main `fc6dd73`）：段階買付の現在の段階をクラウド同期の計画データへ（約定未登録のまま次の段階に進むと「購入しなかった」確認が必要）、目標比率・現金10%を固定仕様として変更不可（違う場合は「固定仕様に戻す」）、③でPLTR売却後30%未満を禁止、③の株数計算に時刻付き為替または10分以内の手入力を必須、売買手数料を計算に反映、NISA・一般の株ロットを編集しても特定に変わらない
- テスト：固定ルールの単体8件（mainの旧コードでは全件失敗）・ブラウザー3件を追加。単体115、ブラウザー60成功・12スキップ。CI合格
- Hostingのみ本番公開（Functionsは変更なし）→ 本番スモーク 50/50、新コードの配信を確認
- 運用上の注意：無料のスポット為替が取れないときは③の株数が出ない（手入力レートで計算可能）。サーバー経由の為替は改善④で対応予定
- **オーナーの本番実機確認**：手入力レートで③の売買案と、買付計画開始後のA日計算（PLTR売却・3銘柄の購入株数・税・手数料）が表示されることを確認 ✅。A日の数値は手計算で検算し一致

## 改善④ 表示の正確さ・為替（2026-11-26、オーナー承認「反映してよい」）
- PR #27（main `f6cf888`）：USD/JPYをまず自前API（`/api/market` の Yahoo `JPY=X`、提供元時刻付き）から取得し、20分以内なら注文計算用（spot）として使用。古い場合（週末など）は従来の取得元→手入力に切替
- VIX・F&Gは1時間以内、SPYは24時間以内の値だけを売買シグナルと取引記録の市場スナップショットに使用（古ければ空欄）。取得失敗・Finnhubキー未設定を明示
- パフォーマンスカード：取得原価未入力のロットを名指し、「アルファ」を「参考：含み益率 − S&P500」に変更、値が出ない理由を表示。注文用でない参考表示は日次ECBでも空欄にならない（PR #25の副作用予防）
- ダッシュボード以外で出たお知らせを右下のトーストに表示。サイドバー表記をV2.7に統一
- テスト：単体4件・ブラウザー4件を追加。単体119、ブラウザー68成功・12スキップ。CI合格
- Hostingのみ本番公開（Functionsは変更なし）→ 本番スモーク 50/50、`serverFx` の配信とV2.7表記を確認

## 改善② クラウド同期（2026-11-26、オーナー承認「反映してよい」）
- PR #28（main `847822b`）：各PCが「最後に保存・取り込みしたクラウドのリビジョン」を記録（`pm_cloud_base_v1`、Googleアカウント別）。別端末だけが変更していれば保存を拒否、両方が変更していれば上書き前バックアップから「別端末での変更」を表示し、専用の確認なしには上書きしない
- 取り込み時、このPCにクラウド未保存の変更があれば確認してJSONバックアップを取る
- `PMData.droppedKeys()`：新しい版で保存された未知の項目があるクラウドデータは保存・取り込みとも拒否。JSONの取り込みでも警告
- テスト：単体4件・ブラウザー5件（Firebase SDKをメモリ上の代替に差し替え）・ルール1件を追加。単体123、ブラウザー78成功・12スキップ、ルール13。CI合格
- Hostingのみ本番公開（ルール・Functionsは変更なし）→ 本番スモーク 50/50、`cloud-sync.js` の配信を確認
- 反映直後はどのPCも「同期記録なし」。各PCで一度「このPC → クラウドに保存」を押すと記録される（内容が同じなら書き込みなし）

## 改善③ 安定性とコスト（2026-11-26、オーナー承認「反映してよい」）
- PR #30（main `a8e800a`）：スクリーナーを1バッチずつ送信（同時6 → 1、429/5xxは1回だけ再試行、失敗バッチを件数と理由で表示）。スクリーナー行の欠損値を必ずnullに（1社の欠損で表全体が描画できない不具合を修正）
- Functions：取得キャッシュに応答サイズ合計40MBの上限、スクリーナーは1リクエスト90秒で打ち切り「時間切れ」行を返す、crumb必須で常に401になるYahoo v10/v7の呼び出しを停止
- `docs/DEPLOYMENT.md` に緊急停止の手順（許可リスト無効化・関数削除・費用上限）とログの扱いの注意を追記
- テスト：単体4件・ブラウザー1件（PC・スマホ）を追加。単体127、ブラウザー80成功・12スキップ、Functionsエミュレーター5/5。CI合格
- Functions（5関数）とHostingを本番公開。台数・同時数・メモリー・タイムアウトの設定は変更なし → 本番スモーク 50/50、新コードの配信を確認、関数ログに起動エラーなし
- **オーナーの本番実測（2026-11-26）**：NASDAQ 100（81銘柄）を全件スキャン → 完了、約10銘柄/10秒（全体で約80秒、SECの毎秒2件制限どおり）。取得できなかった銘柄2件（理由「SECの企業一覧に見つかりません」＝上場廃止・買収等で一覧にない銘柄と推定、銘柄名は画面に出ないため未特定）
- PR #32（main `a69022b`、オーナー承認「反映してよい」）：スクリーナーの完了表示に、取得できなかった銘柄名を理由ごとに表示（12件超は「ほかN件」）。Hostingのみ本番公開 → 本番スモーク 50/50。次回の全件スキャンで2件目を特定し、上場廃止銘柄をリストから外す

## 「今日やること」ガイド（2026-11-26、オーナー承認「反映してよい」）
- PR #33（main `70aec1a`）：売買・リバランス画面の先頭に、前提チェック（実保有確認・固定仕様・注文用USD/JPY）→ 今日従う計算（段階買付の計画があれば段階買付、なければ③）→ 発注順（売却→購入、株数は各計算結果のまま）→ 約定後の登録手順を1枚で表示。段階買付の日は③を使わない（二重計上防止）と明示。ダッシュボードに1行要約。段階買付の「第1弾」表記を「A日」に統一。サイドバー「売買・リバランス」は `#today` を開く
- テスト：単体4件・ブラウザー3件（PC・スマホ）を追加。単体131、ブラウザー86成功・12スキップ。CI合格
- Hostingのみ本番公開 → 本番スモーク 50/50、`today-guide.js` の配信を確認

## 税の扱いの統一（2026-11-26、オーナー承認「反映してよい」）
- PR #35（main `821ca17`）：③と段階買付の譲渡税を共通関数 `Rebalance.capitalGainsTax` に統一。売却手数料を譲渡費用として利益から差し引く（③は従来差し引いておらず、手数料×約20%過大＝1注文最大 約¥700）。通算単位（注文／口座／全体）と切り上げも共通化
- 影響：段階買付（PLTR 1口座）は従来と同値。③は売却時の概算税が手数料分下がる
- 訂正：「同じ損益通算設定でも税額がずれる」との以前の説明は不正確。PLTRのみを売る段階買付では通算設定による差はなく、主因は手数料の扱いだった
- テスト：`tests/tax-consistency.test.js` 3件を追加、`portfolio.test.js` の税額を手数料控除後の手計算値に更新。単体134、ブラウザー86成功・12スキップ。CI合格
- Hostingのみ本番公開 → 本番スモーク 50/50、共通税計算の配信を確認
- 未対応：特定口座の年初来確定損益の入力（実際の源泉徴収額との主な差の原因。保存データの項目追加が必要）

## 改善⑤ 整理（2026-11-26、オーナー承認「反映してよい」）
- PR #37（main `d817df3`）：旧URL向け移行案内（`app/legacy-notice.js`）、旧オリジン専用の「旧ブラウザーデータ／旧ファイル保存先を確認」、JSONBinバックアップ、未使用のFMPキー欄、市場データの第三者CORSプロキシ経路を削除。旧形式JSONファイルの取り込みは維持。埋め込み画面内のリンクを `target="_top"` に修正。README等の古い記述を更新
- データは削除していない。ブラウザーに残る `pm_jb_key`・`pm_jb_bin`・`pm_fmp_key` は未使用のまま残存（必要なら本人が削除）
- テスト：`tests/cleanup.test.js` 3件を追加、関連ブラウザーテストを更新、`legacy-notice.spec.js` は対象と共に削除。単体137、ブラウザー82成功・12スキップ。CI合格
- Hostingのみ本番公開 → 本番スモーク 50/50、`legacy-notice.js` 404・プロキシ／JSONBinのコードが配信されていないことを確認

## 改善⑦ 運用とセキュリティ・コード側（2026-11-26、オーナー承認「確認した・反映してよい」）
- PR #39（main `e960dee`）：アプリ本体・研究3ページにContent-Security-Policyを適用（スクリプト読み込み元と通信先を限定、`frame-ancestors`、`object-src 'none'` 等。インラインスクリプトのため `'unsafe-inline'` は残る）、Permissions-Policy追加、lightweight-charts 4.2.0 を `research/vendor/` から自前配信（unpkg廃止）
- 確認：`tests/hosting-headers.test.js`・`tests/csp.spec.js`（本番と同じCSPで違反ゼロ・未登録の送信先はブロック）。プレビューで実CDN込みの違反ゼロ、**オーナーがプレビューでGoogleログインとクラウド状態の表示を確認** ✅。単体139、ブラウザー88成功・12スキップ。CI合格
- Hostingのみ本番公開 → 本番スモーク 50/50、本番ヘッダー（CSP・Permissions-Policy・X-Frame-Options）と自前配信ファイルを確認、本番画面でCSP違反なし
- **Firestore日次バックアップ（7日保持）を設定**（2026-11-26、オーナー承認「設定してよい」）。復元手順は `docs/DEPLOYMENT.md`。初回バックアップは24時間以内に作成される（作成の確認は未実施）。削除保護は有効、PITRは無効のまま
- 障害通知は未実施（通知先メールの決定待ち）

## 個別企業分析：次の四半期の予想・第1段階（2026-11-26、オーナー承認「追記した・反映してよい」）
- PR #41（main `83e34ac`）：四半期トレンド表の実績の上に「（予）」行（コンセンサス／自分の想定）を点線・斜体で追加。前年同期の実績と日付で照合してYoY等を計算。シグナル判定は旧エンジンを `research/forecast.js` に移植（実データ16四半期でサーバーと一致をテスト）。次回決算日・コンセンサス・EPSサプライズのパネル。自分の想定は銘柄別にブラウザー保存。「投資判断」スコアには使わない
- サーバー：`functions/src/sec/estimates.js`（Finnhub `calendar/earnings`・`stock/earnings`）を `/api/analyze` の `outlook` に追加。キーは `functions/.env` の `FINNHUB_API_KEY`（オーナーが追記、gitignore）
- 実データ確認：Finnhub無料枠で次回決算の売上予想・EPS予想・EPSサプライズ4回分が取得できる（APP・PLTR・NVDAで確認）
- テスト：単体5件・ブラウザー3件（PC・スマホ）を追加。単体144、ブラウザー94成功・12スキップ、Functionsエミュレーター5/5。CI合格
- Functions（5関数）とHostingを本番公開 → 本番スモーク 50/50、`forecast.js` の配信を確認、分析APIのログにエラーなし。**オーナーが本番でPLTRの予想行（2026 Q4（予）コンセンサス $2.71B・+92.5%）を確認** ✅
- 第2段階（8-Kの会社ガイダンス読み取り）は未着手

## ファビコン（2026-11-26、オーナー承認「反映してよい」）
- PR #43（main `5e23daa`）：SVGファビコン、`/favicon.ico`（16・32・48px）、Apple touch icon（180px）、`icon-192/512.png`、`site.webmanifest`、`theme-color`。4ページすべてに設定、ビルドで `favicon.ico` も公開
- テスト：`tests/favicon.test.js` 2件。単体146。CI合格。Hostingのみ本番公開 → 本番スモーク 50/50、アイコン4ファイルの配信（200・正しいContent-Type）を確認

## 個別企業分析：会社ガイダンス（8-K）・予想の第2段階（2026-11-26、オーナー承認「反映してよい」）
- PR #44（main `f307370`）：最新の決算発表 8-K（Item 2.02）のEX-99.1・EX-99.2（SEC書類一覧の「種類」欄で特定）から売上ガイダンスを候補として抽出（範囲・「$x - $y billion」・approximately・±%・Low/High表の5書式）。期間（四半期／通期）・区分別・原文・SECリンク付き。オーナーが「予想行に使う」を押した四半期の候補だけを「会社ガイダンス」行にする。コンセンサスとの差を表示。利益系（非GAAP中心）は原文の参考表示のみ
- 実データ確認：APP・PLTR・NVDA・AVGO・CRDO・RKLBの四半期ガイダンスを正しく読み取り、SOFIは通期のみ（四半期行には使わない）
- 開発中の不具合修正：書類一覧で隣の行の「種類」を拾う → 行単位の解析に変更（テストあり）
- テスト：`tests/guidance.test.js` 7件、ブラウザー1件を追加。単体153、ブラウザー96成功・12スキップ、Functionsエミュレーター5/5。CI合格
- Functions（5関数）とHostingを本番公開 → 本番スモーク 50/50、新コードの配信と分析APIの起動を確認。**オーナーが実画面でPLTRのガイダンス候補（Q4 2026・通期）と採用・コンセンサス比較を確認** ✅
- PR #46（main `b7154b0`）：狭い範囲（$2.649B〜$2.653B）が「$2.65B〜$2.65B」と同じ金額に見える表示を修正（丸めで同じになる場合だけ桁を増やす）。Hostingのみ本番公開 → スモーク 50/50
- 未着手：ガイダンスの答え合わせ（決算後に実績とガイダンスを比べて記録する機能）

## 研究・設計と買い場研究 P0-A／P0-B（2026-11-27、オーナー承認）
- PR #47：`docs/research/` に競合比較・データ実現性・ギャップ分析・優先順位・買い場モデル仕様・ロードマップ（調査・設計のみ）。重要事項：本番の株価・VIX取得に使うYahoo非公式エンドポイントは規約で自動収集が禁止（P0-Eで移行方針を決める）
- PR #48（P0-A）：`research-engine/fetch_fred.py` で FRED の VIXCLS・NASDAQ100・NASDAQCOM・DEXJPUS を取得（APIキー不要）。生データは `data/`（gitignore）のみ、公開リポジトリに入れない
- PR #49（P0-B）：`research-engine/vix_event_study.py`（版 p0b-1、パラメーターは結果を見る前に固定）。1990〜2026のVIX≥30の局面31回で、翌日全額・50/30/20分割・VIX<20待ち・反発確認を比較。120営業日後・円建てで、待つ方法は平均−7.9%（95%区間 −13.5〜−1.2、良かったのは30回中6回）、分割は差なし（−0.7%、区間は0をまたぐ）
- PR #50（P0-B2）：市場分析に研究結果カード。Firestore `users/{uid}/research/{docId}`（本人のみ読み取り・書き込み不可）のルールを本番反映、`scripts/upload-research.mjs` で結果（約55KB）を本人専用ドキュメントに保存、Hostingを本番公開 → スモーク 50/50、ルールテスト14/14。**オーナーがログイン後の画面で研究結果カード（判定・進行中の局面を含む）の表示を確認** ✅
- PR #52（P0-C、2026-11-27、オーナー承認「反映してよい」）：`research-engine/regime_study.py`（版 p0c-1）で毎営業日をトレンド（200日線）・変動（VIXの帯）・下落幅（52週高値から）に分類し、翌日買いの20/60/250営業日後の分布を状態別に集計（局面数・局面単位ブートストラップ区間）。初回出力で局面数が過大と分かり、20営業日以内の再来を同一局面とする数え方に修正（分類・リターン計算は不変）。市場分析に「現在の相場の状態」カード（同じ閾値で自前APIの現在値から判定、取得失敗時は研究データ最終日を明示）。結果 `market-regime`（約57KB）をアップロード、Hosting本番公開 → スモーク 50/50。**オーナーが本番で確認：自前APIの現在値（2026/11/25終値まで）で「下落トレンド（−7.3%）・変動 高（VIX 26.8）・調整（−16.6%）」と判定され、表・切替が表示** ✅
- 2026-11-24時点の状態：下落トレンド・変動 高（VIX 26.4）・調整（−16.0%）。60営業日後（円）の中央値 +2.6%（区間 −7.7〜+13.0%、局面17回）は全期間 +4.6% と差があるとは言えず、下位5%は −36.3%（全期間 −17.5%）
- PR #54（P0-D、2026-11-27、オーナー承認「反映してよい」）：今日やることに「相場の参考」欄（今日の状態と最も近い過去の状態からの60営業日後・円建ての中央値・区間・局面数・下位5%を全期間と比較）。VIX≥30のとき・段階買付の計画中はVIX研究の要点も表示。段階買付カードにも参考1行。売買の株数・順番は変えない（テストで確認）。研究はダッシュボード・売買画面でも読み込む。Hostingのみ本番公開 → スモーク 50/50
- P0-E（PR #56、方針の判断材料）：オーナー決定（2026-11-27）＝案B（無料で縮小）＋Massive無料版、FREDの保存をやめて削除、Fear & Greedは取れたときだけ参考表示。**訂正**：FRED website規約 (p) は保存・キャッシュ・アーカイブを禁止（個人利用の例外なし）しており、P0-Aの「個人利用なら保存可」の前提は確かではなかった
- PR #57（E1、2026-11-28、オーナー承認「反映してよい」）：研究はFREDをメモリ上で取得・計算し保存しない。結果からFREDの値（VIX・指数・200日線の値）を除外（p0b-2＝p0b-1と同一集計、p0c-2＝p0c-1＋「トレンド・下落幅」「下落幅」の比較）。画面はVIXなしでも動作。手元のFRED CSVと旧結果を削除済み。Hosting本番公開後に p0b-2・p0c-2 を本人専用ドキュメントへ上書きアップロード（FREDの値を含む旧版を置換）→ スモーク 50/50
- PR #59（E2、2026-11-28、オーナー承認「反映してよい」）：サーバーの Yahoo 非公式を廃止。現在値＝Finnhub `/quote`、日足＝Massive 無料版（直近2年、毎分5回→12.5秒間隔・6時間キャッシュ）。`^NDX`→`I:NDX`、`^GSPC`→SPY代用（明示）、`^VIX`・`^VXN`・`JPY=X`＝提供元なし。チャートは2年まで（短縮を明示）、旧分析の2021年ピークは「取得できません」表示（IPO後扱いにしない）。VIX・VXNは自動取得終了（手入力は可、手入力VIXは相場判定にも使用）。F&Gは「CNN・非公式・参考」。S&P比較は基準日が2年より前なら計算しない。実キーで現在値・日足・短縮表示を確認。Functions（5関数）＋Hosting本番公開 → スモーク 50/50、関数ログにエラーなし。ログイン後の画面はオーナー確認待ち

## ユーザー対応待ち（ブロッカー）

1. ~~CLI再認証~~ ✅ ／ ~~Webアプリ構成値~~ ✅
2. ~~Firestore作成~~ ✅ ／ ~~Google認証~~ ✅
2b. `firebase init hosting:github`（デプロイ用SA＋GitHub Secret）は**保留**。GitHub認可で会社用アカウントが選ばれやすいため、承認URLは最初からtaka-investでログインしたシークレットウィンドウで開くこと。1回目は反映遅れで失敗し、未使用SA `github-action-1261182527@` が残存（鍵なし、後で削除）
3. ~~本人UIDの登録~~ ✅（画面表示のUIDは l/I の判別が難しいため、`firebase auth:export`で正確な値を確認してから登録した）
4. **SEC_USER_AGENT**: 実際の運用連絡先（例:「FinanceBase 氏名 連絡先メール」）の指定。
5. ~~Blazeプランへの変更~~ ✅ ／ **予算アラート（推奨 月1,000円・50/90/100%通知）の設定確認**

## 未解決事項

- ~~段階買付の現在の弾が主ステート外~~ → PR #25で計画データへ移行済み。
- ~~`validate()`が未知キーを捨てる~~ → PR #28で検出・拒否するようにした（項目を追加する版では`validate()`の更新が必須なのは変わらない）。
- CRDOは通常リバランスでは`wait=true`だが段階買付では購入対象（仕様どおりか要確認）。
- Yahoo v7/v10はcrumb必須。代替データ源の比較が必要（Phase 2）。
- `eps-revisions.js`（Finvizスクレイピング）の移植可否（利用条件）。

## 次の作業

0. （本人）本番URLで証券口座と照合しロット・現金・MOD原価を修正 →「実保有・現金を確認」→ クラウド保存（リビジョン2、リビジョン1は自動でクラウドバックアップ）

1. （再認証後）Firebase側の現状確認 → Webアプリ構成値の反映 → `.firebaserc`。
2. Hostingプレビューチャネル用のGitHub Actions（PR時、手動承認なしで本番に出ない構成）。
3. Phase 2: `masya_app`最新版の`analyze.js`/`screener.js`/`eps-revisions.js`/`sec-8k-guidance.js`を取込 → Q4合成・年次重複除去・FCF・欠損の扱いを修正し、SEC公式値のフィクスチャテストを作成。

## 本番反映 理論株価分析V0（2026-12-05、オーナー承認「承認・本番反映してV1へ」）

- PR #62（main `27adbf7`）：財務データの修正。Hosting → Functions 5本の順に反映し、スモーク 50/50 合格
- SOFIの数値と投資判断が変わる（「判定対象外」）。比較表は `docs/FINANCIAL_VERIFICATION.md` の「V0」

## 本番反映 理論株価分析V2（2026-12-05、オーナー承認「承認・本番反映」）

- PR #64（main `59760d5`）：理論株価分析の画面、保存と分析履歴。V1の計算エンジンもここで初めて画面から使われる
- Firestoreルール → Functions 5本 → Hosting の順に反映し、スモーク 50/50 合格。本番の画面はPC・スマホ幅で表示を確認。ログイン後の保存は本番では未確認（エミュレーターで確認済み）

## 本番反映 理論株価分析V3（2026-12-05、オーナー承認「承認・本番反映」）

- PR #65（main `f12bdc5`）：市場予想との比較、手入力とJSON取り込み。ここまでがMVP
- Functions 5本 → Hosting の順に反映し、スモーク 50/50 合格。ログイン後の「市場予想を取得」は本番では未確認（エミュレーターで確認済み）

## 本番反映 理論株価分析V5（2026-12-05、オーナー承認「承認・本番反映」）

- PR #66（main `feb4377`）：決算後の再評価、理論株価の変動の要因分解、予想と実績の答え合わせ。Bear・Bullの幅を成長率に応じて広げた
- Functions・ルールの変更はなく、Hostingのみ反映。スモーク 50/50 合格、本番のファイル5本がビルドと一致、PC・スマホ幅で表示とエラーなしを確認。ログイン後の再評価カードは本番では未確認（プレビューと画面テストで確認済み）

## 本番反映 理論株価分析V4（2026-12-05、オーナー承認「承認・本番反映」）

- PR #67（main `717153a`）：保有銘柄の横断比較と円建ての将来評価額。保存した前提だけを使い、配分・売買計画は読むだけ
- Functions・ルールの変更はなく、Hostingのみ反映。スモーク 50/50 合格、本番のファイルがビルドと一致、PC・スマホ幅で表示とエラーなしを確認。ログイン後の実データでの横断比較は本番では未確認（画面テストで確認済み）

## 本番反映 理論株価分析V6（2026-12-05、オーナー承認「承認・本番反映」）

- PR #68（main `264c32c`）：簡易DCFとReverse DCF（研究・参考値、保存しない）。SEC抽出に株式報酬TTM・1年以内返済の借入・短期借入金・短期の有価証券・発行済株式数を追加（既存の数値は不変）
- ルールの変更はなし。Functions 5本 → Hosting の順に反映し、スモーク 50/50 合格、本番のファイルがビルドと一致、PC・スマホ幅で表示とエラーなしを確認。ログイン後のDCF欄の実データ表示は本番では未確認（手元からSEC直接で計算を確認済み）

## 本番反映 DCFの成長率がBaseの計画に追従（2026-12-05、オーナー承認「承認・本番反映」）

- PR #69（main `d25f4ea`）：DCFの売上成長率が空欄ならBaseの計画に追従（手入力した値は保持し、消せば再び追従）。適用した成長率と出どころを表示
- Hostingのみ反映。スモーク 50/50 合格、本番のファイル3本がビルドと一致、PC・スマホ幅で表示とエラーなしを確認
- ログイン後の本番でPLTRを分析し、出発点Bを選ぶと成長率欄が「Base 80.9」に追従してDCFが計算されることを確認（保存なし）。借入金はSECの値が2021年の古い値のため手入力0で確認
