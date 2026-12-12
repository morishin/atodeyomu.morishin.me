# 作業報告: ato de yomu の Cloudflare 再構築

## 結果

- 本番 URL: https://atodeyomu.morishin.me （Worker `atodeyomu-rebuild`、Custom Domain。2026-12-13 に切替。workers.dev の URL も残る）
- 新規リソース: D1 `atodeyomu-rebuild`、R2 `atodeyomu-rebuild-images`
- 既存の Workers、D1、R2、Vercel、Supabase、DNS、Google Cloud の設定には触っていません。
- 作業時間: 約 2 時間 14 分（04:16〜06:20、10:01〜10:11 JST。06:20〜10:01 は離席していたため除外）

## 作ったもの

- 土台: Hono（SSR）、htmx 4.0.2、プレーン CSS、Static Assets
- DB: D1（SQLite）、Drizzle の型、`wrangler d1 migrations`
- 認証: Better Auth（Google のみ）。開発用ログインは本番では無効（`/dev/login` は 404）
- 機能: 一覧、追加、既読、削除、トークン API、公開ページ、RSS、sitemap、robots.txt、i18n（ja / en）、予約語、CSRF
- P6 の残り: 自分の未読に追加、すべて既読、公開・非公開の切替、プロフィール編集、API の使い方、退会、Service Worker、アクセス解析（トークン設定時のみ）
- P7: プロフィール画像を R2 に保存。配信は Worker 経由 `/images/:key`

## テスト

- 公開 URL の契約テスト（`test:public-urls`）: 15 件中 15 件合格
- トークン API（`test:token-api`）: 14 件中 14 件合格
- ページ情報の取得（`test:pageinfo`）: 74 件中 68 件合格。既知の差 6 件（以前から）
- 型チェック: 合格
- デプロイ後の確認: `/`、`/robots.txt`、`/sitemap.xml`、`/api/auth/ok` が 200。`/dev/login`、`/nobody`、画像の存在しないキーが 404。`/logout` に別オリジンから POST すると 403。`/login` は Google の認可 URL へ 302。D1 のユーザーは 0 件

## 旧との主な差

- 画像の URL が変わります（Vercel Blob が使えないため）。`User.image` には絶対 URL を入れるので、表示側は変えていません。
- 画像は JPEG、PNG、GIF、WebP のみ、5 MiB まで。SVG は拒否します。
- ダイアログは JS を使わない HTML の popover です。コピーボタンと画像のプレビューはありません。
- `/privacy_policy.html` は正確なパスでのみ 200 を返します（`html_handling: "none"`）。
- sitemap の並び順は `createdAt`、`id` の順に固定しました。

## CSS の作業（決定 14 に沿って、旧アプリの見た目に寄せる）

- 方針: プレーン CSS とブラウザ標準。ビルド工程と依存は増やさない。足りない部品だけ後から headless な状態機械（Zag.js）を検討する。
- コミット `9bc9499`（`rebuild/cloudflare` に push 済み、main には入れていない）:
  - `public/styles/tokens.css` を追加。旧アプリの Park UI preset（neutral の gray と accent、radius sm 基準、duration、easing、shadow）の値を CSS 変数に移した。ダークは `light-dark()` で切り替える。
  - `public/styles/app.css`: ボタン（高さ、太さ、サブ・アウトライン・ゴーストの各スタイル、focus-visible、disabled）、入力欄の focus、タブ、リスト項目の hover、ヘッダー、カード、トースト、ダイアログ（入場と退場を CSS だけで動かす。`@starting-style` と `transition-behavior: allow-discrete`）を Park に寄せた。
  - `prefers-reduced-motion` で transition と dialog の動きを止める。
  - 決定記録（`docs/rebuild/01-decisions.md`）の論点 12 に、合意した組み方を追記。
  - `CSS_VERSION` を 9 に上げた。
- 判断: ボタンの既定の大きさを Park の sm（高さ 2.25rem）に変えた。カードの padding を 1.5rem にした。
- 旧アプリとの主な差（残り）: トーストのアイコン、エラー文字の色（red-11 のまま）、旧の inset 影（dark）、ヘッダーの RSS と「…」ボタンの大きさ、サムネイルの枠色は近似。
- 検証: `npm run lint` は合格。`npm run test:public-urls` は 15 件中 15 件合格（3001 で確認）。token-api と pageinfo は旧アプリ（3000）が要るため、今回は未実行。
- 旧アプリの keyframes（fade-in、slide-in、collapse、spin、skeleton-pulse）は Park preset にある。以前の「カスタムの keyframes は無い」という記述は誤り。
- 追加のコミット（すべて `rebuild/cloudflare`、push 済み）:
  - `0865d68` ダークモードのコントラスト: body の背景を canvas（ダーク #111）にして、カードやダイアログと区別。ランディングの例画像はダーク時だけ明るさを下げた。ランディングとユーザーページのテキストは、ダークで計算上すべて 4.5:1 以上（ライトは目視のみ）。
  - `e2e3153` トーストにアイコン（成功は CircleCheck、失敗は CircleX 相当）。インライン SVG で、`aria-hidden`。文言は変えていない。
  - `1179ac4` app.css の分割: エントリは `@import` と `@layer` の順序だけ。`tokens` / `base` / `layout` / `components/`（10 ファイル）/ `pages/`（3 ファイル）。代表 3 画面をライトとダークの 6 状態で、計算済みスタイルのハッシュを分割前と比べて一致。
- キャッシュ: `@import` 先のファイルは `app.css?v=` では分かれないので、各 `@import` の URL に `?v=12` を付けた。CSS を変えるときは、`src/views/renderer.tsx` の `CSS_VERSION` と `app.css` 内の `?v=` の両方を上げる。
- 残りの差: ランディングのヒーローのロゴアイコンと機能カードの 1px 枠は省いたまま（アイコンは省く方針）。ヘッダーの RSS と「…」ボタンの大きさ、サムネイルの枠色は近似。「ユーザー名を保存」の赤は意図どおり（確認を伴う操作）。
- 検証（最終）: `npm run lint` 合格。`npm run test:public-urls`（3001 起動中）15 件中 15 件合格。token-api と pageinfo は旧アプリ（3000）が要るため未実行。

## 2026-12-12 の後片付け

- `wrangler.jsonc` の `env.production` と CLAUDE.md の本番手順は、コミット `2c279d2` で反映済み（下の「残る作業」の 2・3 は解消）。
- 報告書の更新は `1fe919f`。`2c279d2` 以降、ローカル D1 には確認用のテストユーザーとページが入っている（ローカルのみ、本番とは無関係）。

## 2026-12-13 の作業（UI 調整から本番切替まで）

- UI の差分修正: 一覧ページを旧アプリに合わせた（サイズ、余白、タブの下線、ポップオーバーのメニュー、プロフィールのダイアログ。`fdda053`）。ランディングの文字組と見出しのアイコンも合わせた（`95c46e7`）。
- Lucide: 旧アプリが使っていた lucide-static 0.427.0 を SVG スプライト（`public/icons/lucide-0.427.0.svg`、`src/views/icons.tsx`）で使う。一覧のヘッダー、RSS ダイアログ、スピナー、狭い画面の調整も同時に行った（`232e334`）。
- タブの htmx 化: 未読・既読タブを htmx の差し替え（`hx-get` / `hx-push-url`）にし、下線をビュートランジションで動かす（Chrome でも下線が動くようにした。`a4c15d4`）。
- 名前の日本語統一: 日本語 UI の表記を「あとで読む」にした（`48a5046`）。英語表記は「ato de yomu」のまま。「Tsundoku」への改名は保留（ドメイン `tsundoku.ing` は未購入）。
- データ移行: 旧 Supabase から本番 D1 へ。user 38、account 38、page 401。Session は移していない（再ログイン）。
- DNS 切替: 旧 Vercel の CNAME を削除し、Custom Domain `atodeyomu.morishin.me` を Worker に設定した（`2d22eb5`）。旧アプリは本番では動いていない。
- OAuth の修正: 本番用の Google クライアントを新規に用意し、シークレットで設定。開発用（`atodeyomu-dev`）とは別。redirect URI は `https://atodeyomu.morishin.me/api/auth/callback/google`。
- テスト: public-urls のテストの private バッジの確認を直した（`46fe56e`）。
- 本番の最新の deploy は Version `a0497dfd-1a3e-45c0-9c13-007459ca332c`（その後はテストのみ変更）。
- 作業時間: この日の分は記録していない（上の時間は 2026-12-12 までの分）。

### 残る作業（2026-12-13 時点）

- `rebuild/cloudflare` を `main` にマージするか（ユーザーの判断待ち）。
- 旧 Vercel プロジェクトの削除（ユーザーの判断）。
- 移行用の作業ファイル（scratchpad の `migration` と `d1dry`）の削除（権限でできなかった。ユーザーが手元で消す）。
- トークン API と pageinfo のテスト（旧アプリを 3000 番で動かす必要があり、未実行）。
- 英語表記の名前の決定。
- アクセス解析（`CF_WEB_ANALYTICS_TOKEN`）は任意。
- 画像の配置先と古い画像の削除方針。
- ランディングの Feature カードのアイコン（未対応）。
- メニューの閉じるアニメーション（未実装。JS なしでは難しい）。

## 残る作業（2026-12-12 時点の記録）

1. **Google ログインのリダイレクト URI を追加（あなたの作業）**
   Google Cloud Console の OAuth クライアントに次を追加してください。
   `https://atodeyomu-rebuild.morishin.workers.dev/api/auth/callback/google`
   追加するまで Google ログインは失敗します。
2. （解消: `2c279d2`）wrangler.jsonc の `env.production`
3. （解消: `2c279d2`）CLAUDE.md の本番手順
4. **アクセス解析**
   Cloudflare Web Analytics のトークンは未設定です。必要なら `CF_WEB_ANALYTICS_TOKEN` を設定します。
5. **画像の公開方法（決定 8）**
   今は Worker 経由です。R2 のカスタムドメインに変える場合は、`IMAGES_PUBLIC_BASE_URL` を設定します。
6. **予約語と既存ユーザーの名前**
   P8（本番データの取り込み）の前に、既存ユーザーの名前が予約語に当たらないかを確認します。
7. **P8（本番データの移行）**
   Supabase と Vercel Blob からの移行は未実施です。ユーザーの承認が必要です。
8. **古い画像の扱い**
   差し替えや退会のときに R2 の画像を消すかを決める必要があります。今は消しません（旧と同じ）。
