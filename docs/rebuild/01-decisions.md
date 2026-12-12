# 01. 再構築の意思決定（Cloudflare 中心）

- 作成日: 2026-12-12
- 入力: `docs/rebuild/00-inventory.md`（既存機能の棚卸し）、事実確認メモ（確認日はすべて 2026-12-12）、リポジトリの `CLAUDE.md`
- 表記ルール:
  - **【事実】** 情報源で確認できたこと（情報源を併記。確認日は特記がない限り 2026-12-12）
  - **【私見】** 推測。検証していない
  - **【未確認】** 調べたが確認できなかったこと
- 詳細な移行手順は `02`（別文書）に委ねる。この文書は方針と判断材料だけを書く。

---

## 0. 背景と動機

現状は Vercel でホスティングし、DB は Supabase（PostgreSQL）。**構成自体に不満はない**。そのうえで、次の理由から Cloudflare 中心に作り直すことを検討する。

- 前提: 個人アプリは Cloudflare への移行を進めている。
- **動機1**: ローカル開発で Docker の PostgreSQL を立てるのが面倒。SQLite で開発できると楽になる。
- **動機2**: 本番でも SQLite（Cloudflare D1）を使うことを検討したい。
- **動機3**: 本番では Cloudflare Workers のエッジ機能を活かし、早く応答させたい。

守る前提（変えないもの）:

- **トークン API**（`POST /api/users/{userName}/pages`、`Authorization: Bearer <personalAccessToken>`）の挙動を変えない。iOS ショートカット・Chrome 拡張・Alfred が使っており、どのレスポンスのフィールドを読んでいるかは不明（棚卸し 5.5）。**互換性を最優先する。**
- **公開ページの URL**（`/{userName}`、`/{userName}?read=1`、`/{userName}/rss`、`/en`、`/robots.txt`、`/sitemap.xml`）と、その動き（非公開なら 404 など）を変えない。
- PWA の Share Target（`POST /api/pages`）も同じパス・同じ入力で動かす。

---

## 結論の要約

| # | 論点 | 推奨 | 主な理由 |
|---|---|---|---|
| 1 | フレームワーク/描画 | **Hono + `hono/jsx`（SSR）+ htmx 4.x（4.0.2 に固定）** | Workers ネイティブで軽い（動機3）。DB・認証・画像は結局作り直すので、Next.js を残す利点が小さい。htmx 4.x はユーザー決定 |
| 2 | DB | **D1（作成時に location hint `apac`）。read replication は最初は無効** | Cloudflare 内での選択肢では、動機1・2 を両方満たすのは D1。Supabase 維持ではローカルに Postgres が残る |
| 3 | スキーマ管理・ORM | **`wrangler d1 migrations`（連番 SQL、Cloudflare 標準）で適用する。連番 SQL は Drizzle のスキーマから `drizzle-kit generate` で生成し、Git で管理する**。クエリの ORM（型・クエリビルダー）は Drizzle。psqldef は廃止 | ユーザー決定（Cloudflare の標準方式に従い、連番ファイルを許容）。CF Docs が Drizzle の生成物を `migrations_pattern` で適用する形を記載。Prisma の D1 対応は Preview でトランザクションが無視される |
| 4 | デプロイ先 | **Workers + Static Assets。Workers Free で始める。ページ情報の解析は HTMLRewriter で実装する（happy-dom は使わない）。Paid（最低 $5/月）の要否は運用後に判断** | D1 は Free でも使える。計測（Free、22 サイト × 2 回）で HTMLRewriter の CPU 時間は中央値 2.5 ms・最大 32 ms、制限超過 0 件。10 ms を前提に設計する |
| 5 | 認証 | **Better Auth（Google のみ、D1）。トークン API は認証ライブラリを通さず自前で照合** | Auth.js は Better Auth チームの管理下に入り、新規は Better Auth が推奨。トークンは `User` の列なのでそのまま移せる |
| 6 | 画像保存 | **R2（カスタムドメインで公開配信）。既存 1 件は手動コピー** | 対象は 1 件・約 2.36 MB のみ。egress 無料 |
| 7 | データ移行 | **本番データを早めに `pg_dump` 等で手元に取り出して保管し、変換して D1 に投入** | Supabase Free はバックアップをダウンロードできず、切替後は低アクティビティで一時停止する |
| 8 | 移行の進め方 | **別ホスト名で新環境を検証 → 短い書き込み停止を受け入れて一括切替。二重書き込みはしない**。Vercel は切り戻し用に一定期間残す | 規模が小さく、並行運用の複雑さに見合わない。トークンと URL が同じなら外部クライアントは設定変更不要 |
| 9 | アナリティクス・監視 | **Cloudflare Web Analytics + Workers Logs / Issues。Sentry は必要になったら `@sentry/cloudflare` で再利用** | 無料で、追加の外部サービスなしで始められる |
| 10 | DNS/ドメイン | **TTL を下げて待つ → CNAME 削除 → 直後に Workers Custom Domain を追加**（アクセスが少ない時間帯） | Custom Domain は既存 CNAME と共存できない |
| 11 | 既存データの確認 | **移行作業の前に、本番 `DATABASE_URL` の接続先と行数・サイズをユーザーが確認する** | Supabase コネクタから本番プロジェクトを読めず、件数もスキーマの実体も未確認 |
| 12 | CSS / スタイリング | **通常の CSS（CSS 変数）。Static Assets で配信し、ビルド工程は持ち込まない。ダークモードは `prefers-color-scheme`**。Panda CSS / Park UI は使わない（ユーザー決定） | 現行の Park UI の生成コンポーネントは React（`@ark-ui/react`）に依存し、`hono/jsx` では使えない見込み。ビルド工程なしで Workers の Static Assets にそのまま置ける |

## ユーザーに決めてほしい項目

1. **フレームワーク**: Hono + JSX + htmx（UI を全面的に書き直す）でよいか。UI の書き直しを避けたいなら vinext を選ぶか。**htmx は 4.x を使うことはユーザーが決定済み**（4.0.2 に固定）。（→ 論点1）
2. **本番 DB を D1 にするか**（Supabase を維持しない）。（→ 論点2）
3. **スキーマ管理は `wrangler d1 migrations`（連番 SQL マイグレーション、Cloudflare 標準）で行う**（**ユーザーが決定済み**。連番ファイルは許容する。psqldef は廃止）。連番 SQL は Drizzle のスキーマから `drizzle-kit generate` で生成して Git で管理し、適用は `wrangler d1 migrations apply` で行う。クエリの ORM は Drizzle。hazel と `drizzle-kit push` は採らない。残る確認は、生成物の配置（`migrations_pattern`）と Drizzle のバージョン固定（P1 で確かめる）。（→ 論点3）
4. **Workers は Free で始め、計測結果に基づき Paid（最低 $5/月）の要否を運用後に判断する**（Free で始めることと、ページ情報の解析を HTMLRewriter で実装することはユーザーが決定済み）。現在のアカウントのプラン（Free / Paid）は未確認。（→ 論点4）
5. **移行時に全ユーザーが再ログインになることを許容するか**（既存セッションの引き継ぎは未確認で、引き継がない前提で推奨している）。（→ 論点5）
6. **トークン API の既存の緩い挙動（`Bearer ` を含まなくても通る、ユーザー不在 404 とトークン不一致 401 で区別できる等）をそのまま残すか**。推奨は「そのまま残す」。（→ 論点5）
7. **ページ情報取得（`PageInfo`）にタイムアウト・サイズ上限・SSRF 対策を足すか**。足すと、今は保存できているページが失敗する可能性がある（仕様変更）。（→ 論点1・5 の関連）
8. **プロフィール画像の公開ホスト名**（例: `img.atodeyomu.morishin.me`）と、アップロード機能自体を残すか。（→ 論点6）
9. **切替時の短い書き込み停止（数分〜程度を想定、未計測）を許容するか**、切替の日時帯。（→ 論点7・8・10）
10. **Vercel のプロジェクトと Supabase をいつまで残すか**（切り戻し用の保持期間）。（→ 論点8）
11. **エラー監視に Sentry を使い続けるか**。Vercel に残っている `SENTRY_*` 環境変数をどうするか。（→ 論点9）
12. **既存の不具合的な挙動を引き継ぐか直すか**（例: 他人の非公開ページを `pageId` で自分の未読にコピーできる、メールのローカル部から自動生成した名前に `.` が入ると自分のページが 404 になる）。推奨は「新環境ではまず同じ挙動で移し、直すなら移行後に別途」。（→ 論点8）
13. **本番 DB の確認**: `DATABASE_URL` の接続先が Vercel Marketplace 経由の Supabase と同じかを確認し、行数・サイズを教えてほしい（または読み取り権限を用意してほしい）。（→ 論点11）
14. **CSS は通常の CSS（CSS 変数を使う）にする**（**ユーザーが決定済み**）。Workers の Static Assets で配信し、ビルド工程（Panda CSS の codegen など）は持ち込まない。ダークモードは `prefers-color-scheme` で切り替える。Panda CSS と Park UI は移行後は使わない（Panda のトークンは CSS 変数に移す材料として使ってよい）。見た目をどこまで再現するかは画面の作業（P3 以降）で決める。最低条件は、一覧・追加・既読・削除の操作が分かること。（→ 論点12）

---

## 論点1. フレームワーク/描画

### 選択肢

| 案 | 概要 |
|---|---|
| A. Hono + `hono/jsx`（SSR）+ htmx | サーバーで HTML を返し、操作は htmx の部分更新。UI は全面書き直し |
| B. Astro（`@astrojs/cloudflare`） | 公開ページは SSR/静的、操作部分はアイランド |
| C. Next.js を vinext または OpenNext で Workers へ | 既存の App Router・Server Actions を活かす |

### 確認済みの根拠

- **vinext**
  - 【事実】CF Docs の Next.js ガイドは vinext を「Next.js アプリを Workers で動かす既定の方法」として推奨し、同じページで「vinext is in beta」と記載。OpenNext は互換性の問題で vinext に移れない既存アプリ向けの位置づけ。（https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/）
  - 【事実】Cloudflare ブログ（2026-09-28）は「Vinext 1.0」を production-ready として発表。App Router / Pages Router / RSC / Server Actions / middleware / ISR に対応、`"use cache"` は限定的。npm latest は `1.4.8`（2026-12-07 更新）。（https://blog.cloudflare.com/vinext-nextjs-on-vite/）
  - 【事実】GitHub README は「Under active development」で、全アプリの drop-in 代替ではないと記載。Vercel 専用機能（Vercel Blob 等）は対象外。（https://github.com/cloudflare/vinext）
  - **食い違い**: CF Docs は「beta」、ブログは「1.0 / production-ready」、README は「Under active development」。どれが現状を正しく表すかは判断できない。
- **OpenNext**
  - 【事実】`@opennextjs/cloudflare` npm latest `1.21.0`。Next.js 16 全版と 15 の最新 minor に対応。コミュニティ保守。Worker サイズ上限を「Free 3 MiB / Paid 10 MiB（圧縮後）」と記載。（https://opennext.js.org/cloudflare）
  - **食い違い**: CF Docs の Workers 制限ページは「64 MiB（非圧縮）、圧縮後の制限なし」。（https://developers.cloudflare.com/workers/platform/limits/）どちらが現行か断定できない（CF Docs のほうが一次情報だが未確定）。
- **Astro**
  - 【事実】`@astrojs/cloudflare` v15.0.0（2026-12-11 更新）、Astro v7.4.0 以上が必要。v15 で Wrangler の設定が `cf` CLI と `cloudflare.config.ts` に置き換わった。sessions は Workers KV を使う（`session: false` で無効化可）。（https://docs.astro.build/en/guides/integrations-guide/cloudflare/）
- **Hono / htmx**
  - 【事実】Hono npm latest `5.0.1`（2026-12-10）。Workers では `c.env` でバインディングを使い、`process.env` は既定で使えない。（https://hono.dev/docs/getting-started/cloudflare-workers）
  - 【未確認】Hono 5 の JSX（`hono/jsx`、`jsxRenderer`）の Workers での具体的な制約（参照ページに記載なし）。
  - 【事実】htmx 4.0.0 は 2026-08-28 リリース。npm dist-tags は `latest = 2.0.11`、`next = 4.0.2`。公式は「2.x を latest、4.x を next のまま 2027 年初頭まで維持」「2.x は無期限サポート」と明記。（https://four.htmx.org/announcements/2026-08-28-htmx-4.0.0-is-released）
  - 【事実】4.x の主な破壊的変更（同アナウンス）: 属性継承が明示的になった（`hx-confirm:inherited` のように書く）、イベント名の変更（`htmx:before:request` 形式）、履歴キャッシュ（localStorage）の廃止（戻る操作で再取得する）、`hx-vars` の削除、`hx-disable` → `hx-ignore`、内部が XHR から `fetch()` へ。
  - 【未確認】htmx 4 の「stable」という明示的な表記（アナウンスに stable の語は無い）。
- 【事実】Server Actions・`useActionState`・SWR は Hono/Astro には無い概念で、案 A・B では書き直しになる（コード構造から）。
- 【事実】現行 UI は Panda CSS + Park UI（`src/components/park-ui/**` は生成物）。（棚卸し 1 章、`CLAUDE.md`）

### 推奨: 案 A（Hono + `hono/jsx` SSR + htmx 4.x）

理由:

- **動機3（速さ）**: Workers 上で最も素直に動く構成。【私見】フレームワークのランタイムが小さいほど起動とバンドルが軽く、応答も速くなりやすい（未計測）。
- **作り直す範囲はどの案でも大きい**: DB（Prisma → Drizzle/D1）、認証（NextAuth → Better Auth）、画像（Vercel Blob → R2）、ページ情報取得（happy-dom → HTMLRewriter。ユーザー決定、論点4）は、案 C を選んでも作り直しになる。【私見】Next.js を残して得られるのは UI コードの再利用だけで、その UI も Park UI・React Compiler が vinext で動くかは【未確認】。
- アプリの画面は少ない（ランディング、`/welcome`、`/[userName]`、ダイアログ類）。【私見】サーバー描画 + 部分更新で十分表現できる。
- htmx は **4.x を使う（ユーザー決定）**。npm の `latest` は 2.x なので、`npm install` で既定のまま入れると 2.x が入る。**`next` タグの 4.0.2 を明示してバージョンを固定する**（範囲指定にしない）。

案 C（vinext）を選ぶ条件: 「UI の書き直しを最小にしたい」を優先する場合。その場合でも、Panda CSS / Park UI / React Compiler の動作を最初に試作で確認すること。

### リスク

- UI の全面書き直しで、表示や操作の細部（トースト、confirm、タブの件数バッジ、View Transition、「もっと見る」の条件など）が変わる。棚卸し 3.1 をチェックリストにして突き合わせる必要がある。
- Park UI（React 前提）は `hono/jsx` では使えない（【私見】Park UI が React 向けのコンポーネント集であることからの推測）。見た目を合わせるには CSS を書き直す。CSS の方式は論点12（決定事項 14、ユーザー決定: 通常の CSS）。
- `hono/jsx` の制約が【未確認】。
- **htmx 4.x のリスク**:
  - 【事実】4.x は 2027 年初頭まで npm の `next` タグ扱いで、`latest` は 2.x のまま（同アナウンス）。【私見】依存更新ツールやタグ指定なしの `npm install` では 2.x が選ばれるので、固定が外れないよう注意する。
  - 【私見】Web 上の解説・サンプルの多くは 2.x 以前の書き方（属性の暗黙の継承、旧イベント名、`hx-vars`、`hx-disable`）で、そのまま写すと 4.x では動かない。公式の 4.x のドキュメントを基準にする。
  - 【私見】属性継承が明示的になったので、`hx-confirm` などを親要素に書いて子に効かせる場合は `:inherited` を付ける必要がある。confirm（「すべて既読にする」等）の再現で注意する。
  - 【私見】履歴キャッシュが無く戻る操作で再取得するため、一覧の「もっと見る」で読み込んだ状態は戻ったときに保たれない可能性がある。現行の挙動（棚卸し 3.1）と比べて確かめる。

### ユーザーに決めてほしい点

- 案 A で UI を書き直してよいか、案 C（vinext）で既存 UI を残すか。（決定事項 1）
- htmx は 4.x（4.0.2 に固定）でユーザーが決定済み。（決定事項 1）

---

## 論点2. DB（D1 か Supabase 維持か）

### 選択肢

| 案 | ローカル開発 | 本番 |
|---|---|---|
| A. D1 | `wrangler dev` のローカル D1（SQLite） | D1 |
| B. Supabase 維持 | Postgres（Docker か Supabase CLI） | Supabase + Hyperdrive |

### 確認済みの根拠

- **D1 のローカル開発**: 【事実】`wrangler dev`（または `cf dev`）は既定でローカルモード（Miniflare + workerd）。本番と同じ SQLite エンジンでエミュレートされた D1 が動き、**Docker は不要**。マイグレーションは `wrangler d1 migrations apply <db> --local`。（https://developers.cloudflare.com/d1/best-practices/local-development/）この計画でもこの連番マイグレーションで適用する（論点3）。
- **D1 の制約**（https://developers.cloudflare.com/d1/platform/limits/ 、確認日 2026-12-12）:
  - 【事実】1 DB あたりのサイズ上限は **Free 500 MB / Paid 10 GB**（10 GB は引き上げ不可）。アカウント全体のストレージ上限は Free 5 GB / Paid 1 TB で、1 DB の上限とは別。
  - 【事実】DB 数は Free 10 / Paid 100 万（10 万個まで込み）。
  - 【事実】1 Worker 呼び出し（リクエスト）あたりのクエリ数 Free 50 / Paid 1,000（`batch()` は 1 回と数える）。Time Travel Free 7 日 / Paid 30 日。
  - 【事実】D1 は Workers Free でも使える（D1 の FAQ: "Yes, the Workers Free plan will always include the ability to prototype and experiment with D1 for free."）。無料枠・料金は論点4。
  - 【事実】書き込みは単一プライマリ。各 DB は 1 クエリずつ処理する（平均 1 ms なら最大約 1,000 qps）。
  - 【事実】`batch()` は 1 つのトランザクションで atomic。`BEGIN` / `COMMIT` は拒否され、対話的トランザクションの API は記載なし。
- **場所の指定**: 【事実】作成時に location hint `apac` を指定できるが「保証ではない」。東京など都市単位の指定はできない。作成後の変更可否は記載なし。（https://developers.cloudflare.com/d1/configuration/data-location/）
- **read replication**: 【事実】レプリカは APAC を含む各リージョンに置かれる。Sessions API（`withSession()`）を使わないと効かず、全クエリがプライマリへ行く。書き込みはプライマリへ転送される。（https://developers.cloudflare.com/d1/best-practices/read-replication/）【未確認】GA か beta か。
- **Supabase 維持の場合**: 【事実】Workers からは Hyperdrive で接続し、Supabase の Direct connection 文字列を使う。Free は 1 日 10 万クエリ。（https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/supabase/、https://developers.cloudflare.com/hyperdrive/platform/pricing/）Placement Hints（`region = "aws:ap-northeast-1"` など）で Worker を DB の近くで動かせる。（https://developers.cloudflare.com/workers/configuration/placement/）
- 【事実】本番の Supabase は Vercel Marketplace 経由の Free プラン、Vercel 側の metadata は `region: hnd1`（Vercel コネクタ）。Supabase Free は 7 日間の低アクティビティで一時停止する（Supabase Docs）。
- **既存の Cloudflare 資源**: 【事実】アカウントには既に D1 が 3 つある（`reading-list-dev` 53 KB、`reading-list-local` 0、`cloudflare-pages-d1-hono-db` 0）。Workers は 16 本ある（`*-morishin-me` 等）。（Cloudflare コネクタ、2026-12-12）
  - 【私見】`reading-list-*` という名前から、このアプリ（read-later サービス）を D1 で作る試作を過去に行った可能性がある。中身（53 KB）を見れば判断できるが、今回は読んでいない。新環境の D1 は既存のものを流用せず新しく作る（`apac` hint は作成時に指定するもので、既存 DB の hint の有無も、作成後に変えられるかも分からないため）。
  - 【事実】D1 Free の DB 数の上限は 10（上記の limits ページ）。【私見】既存 3 つに、本番用・検証用を足しても 5 つで収まる。不要な既存 D1 を消すかはユーザーの判断。

### 推奨: 案 A（D1。location hint `apac` で作成。read replication は最初は無効）

理由:

- **Cloudflare 内での選択肢では、動機1・2 を満たすのは D1**。Supabase を残すと、ローカルでは結局 Postgres が要る（【私見】Supabase CLI も Docker を使う）。Cloudflare 以外の SQLite 系サービスは今回比較していない。
- 既存のクエリは D1 で書ける見込み。【私見】`prisma.$transaction([findMany, count])` は `batch()` に、upsert は SQLite の `INSERT ... ON CONFLICT DO UPDATE` 1 文にできるので、対話的トランザクションが無くても困らない。
- 【私見】このアプリの規模では、D1 のサイズ・スループットの制限は問題になりにくい（ただし本番の件数・サイズは【未確認】、論点11）。【事実】Free の 1 DB 上限は 500 MB で、現行の Supabase Free の DB 枠（500 MB、論点11）と同じ値。本番のサイズが 500 MB に近い場合は Paid（10 GB）が要る。
- read replication を最初は無効にする理由: 【私見】プライマリが APAC に置かれれば日本からの読み書きはどちらも近く、レプリカの効果は主に海外からの閲覧に限られる。Sessions API を入れるとコードが複雑になる。

### リスク

- `apac` hint は保証ではなく、実際の配置先（東京かシンガポール等か）と日本からの実測レイテンシは【未確認】。【私見】日本のユーザーに限ると、現状（`hnd1` + 東京の Supabase）と比べて大きく速くはならない可能性がある。動機3 の効果は、主に論点4 の「公開ページのエッジキャッシュ」と海外からのアクセスで出ると見ている。
- SQLite と PostgreSQL の挙動差。【私見】`ORDER BY readAt DESC` で PostgreSQL は NULL を先頭、SQLite は末尾にする（一般的な仕様だが今回は出典未確認）。未読/既読でクエリを分けているので実害は小さい見込みだが、`NULLS FIRST` を明示して現行と同じ順序にする。日時（`TIMESTAMP(3)`）と真偽値（`BOOLEAN`）の表現も変わる（論点7）。

### ユーザーに決めてほしい点

- 本番 DB を D1 にしてよいか。（決定事項 2）

---

## 論点3. スキーマ管理・ORM

### 選択肢

前提（ユーザーの決定）: **スキーマ管理は Cloudflare の標準方式（`wrangler d1 migrations`）に従う。連番の SQL マイグレーションファイルは許容する**。型と ORM の扱いは、公式ガイドが示す組み合わせに従う。

| 案 | 概要 | 方式 |
|---|---|---|
| A. `wrangler d1 migrations` のみ（SQL を手書き） | `wrangler d1 migrations create` で空の連番ファイルを作り、SQL を手で書いて `apply` | 連番（Cloudflare 標準） |
| B. Drizzle（`drizzle-kit generate`）+ `wrangler d1 migrations` | Drizzle の TypeScript スキーマから差分 SQL を生成し、wrangler で順に適用。クエリと型も Drizzle | 連番（Cloudflare 標準 + ORM） |
| C. Prisma（`@prisma/adapter-d1`）+ `wrangler d1 migrations` | `prisma migrate diff` で SQL → wrangler で適用 | 連番（比較用） |
| D. hazel | あるべきスキーマを `CREATE` 文で書き、`plan` / `apply` で適用 | 宣言的（決定により不採用。比較の参考） |
| E. `drizzle-kit push` | Drizzle のスキーマを D1 に直接反映。マイグレーションファイルを作らない | 宣言的（決定により不採用。比較の参考） |
| F. sqldef（`sqlite3def`） | `schema.sql` を正とし差分を出す | 宣言的（D1 対応を確認できず不採用） |

### 確認済みの根拠

- **`wrangler d1 migrations`**（https://developers.cloudflare.com/d1/reference/migrations/ 、https://developers.cloudflare.com/d1/cli-commands/ 、確認日 2026-12-12）:
  - 【事実】マイグレーションは `migrations` フォルダの `.sql` ファイルで、ファイル名にバージョン番号を持ち、順に並ぶ。`wrangler d1 migrations create` は既存の最大番号の次の番号で空のファイルを作る（例: `0000_create_user_table.sql`）。
  - 【事実】置き場所は既定で `migrations/`、適用済みの記録は既定で `d1_migrations` テーブル。Wrangler 設定の D1 バインディングに `migrations_dir` / `migrations_table` / `migrations_pattern`（glob）を書いて変えられる。`migrations_pattern` を使うときは `migrations_dir` も必須で、パターンは `migrations_dir` で始める。記録される名前は `migrations_dir` からの相対パス。
  - 【事実】`list` は未適用のマイグレーションを表示し、`apply` は未適用のものを順に適用する。`apply` は適用前に確認を求め、適用後にバックアップを取る。CI など非対話環境では確認を省くが、バックアップは取る。
  - 【事実】**適用中にエラーが出たら、そのマイグレーションはロールバックされ、それ以前に成功したマイグレーションは適用されたまま残る**（CLI commands ページの `d1 migrations apply` の記述）。**以前のマイグレーションを取り消す（down）コマンドの記載は無い**。
  - 【事実】`apply` / `list` には `--local`（`wrangler dev` 用のローカル DB）と `--remote`（リモート DB）のフラグがある。`cf` CLI は既定でリモート、`--local` でローカル。【未確認】**Wrangler で `--local` / `--remote` を省いたときの既定**は、確認したページに書かれていなかった。この計画では常にどちらかを明示する。
  - 【事実】DB の指定はバインディング名でもデータベース名でもよいが、バインディング名は変わりうるので、データベース名を使うことを推奨している。
  - 【事実】FK 制約に反する変更の前には `PRAGMA defer_foreign_keys = true` を使う場合がある。
- **Drizzle との組み合わせ**:
  - 【事実】Cloudflare の D1 ドキュメントに **Drizzle の統合ガイドは無い**（D1 のページ一覧 https://developers.cloudflare.com/d1/llms.txt にあるチュートリアルは Prisma ORM のみ、確認日 2026-12-12）。
  - 【事実】ただし D1 の Migrations ページに、**Drizzle のようにマイグレーションをサブディレクトリに書く ORM 向けの設定**が書かれている: `migrations_dir = "migrations"`、`migrations_pattern = "migrations/*/migration.sql"` のように指定する。また `wrangler d1 migrations create` はトップレベルにしかファイルを作らないため、**Drizzle の場合は新しいマイグレーションを `drizzle-kit generate` で生成する**よう記載している。（https://developers.cloudflare.com/d1/reference/migrations/）つまり「Drizzle のスキーマ → `drizzle-kit generate` で SQL → `wrangler d1 migrations apply` で適用」は CF Docs が想定している組み合わせ。
  - 【事実】Drizzle の D1 接続ページ（https://orm.drizzle.team/docs/connect-cloudflare-d1 、確認日 2026-12-12）は、`drizzle-orm@rc` / `drizzle-kit@rc` の導入、Wrangler 設定に `migrations_dir`（例 `"drizzle/migrations"`）を書くこと、`drizzle(env.<BINDING>)` でのクエリを示す。**`wrangler d1 migrations apply` での適用手順は書かれていない**（マイグレーションは別ページへのリンクのみ）。
  - 【事実】Drizzle の D1 入門ページ（https://orm.drizzle.team/docs/get-started/d1-new 、確認日 2026-12-12）は Wrangler 設定で `migrations_dir = "drizzle"` とし、`drizzle-kit generate` で生成・`drizzle-kit migrate`（または `push`）で適用する手順。こちらも `wrangler d1 migrations apply` には触れていない。`drizzle.config.ts` は `dialect: 'sqlite'`、`driver: 'd1-http'`（アカウント ID・DB ID・トークン）。
  - 【事実】`drizzle-kit generate`（https://orm.drizzle.team/docs/drizzle-kit-generate 、確認日 2026-12-12）は、マイグレーションごとにタイムスタンプ名のフォルダを作り、`migration.sql` と `snapshot.json` を置く（例 `drizzle/20242409125510_premium_mister_fear/`）。生成した SQL は drizzle-kit 以外の方法（外部ツールや直接実行）でも適用できると記載。`--name` で名前を、`--custom` で手書き用の空ファイルを作れる。
  - 【事実】Drizzle は `typeof users.$inferSelect` / `$inferInsert`（または `InferSelectModel` / `InferInsertModel`）でテーブル定義から行の型を得られる。（https://orm.drizzle.team/docs/goodies 、確認日 2026-12-12）
  - 【事実】Drizzle: npm latest `drizzle-orm 0.45.4` / `drizzle-kit 0.31.11`、1.0 は RC（`1.0.0-rc.6`）。`drizzle-orm/d1` で D1 バインディングを直接使える。（https://orm.drizzle.team/docs/connect-cloudflare-d1）
  - 【未確認】上記のフォルダ形式（タイムスタンプ名フォルダ + `migration.sql`）が、固定する Drizzle のバージョン（0.45 系か 1.0 RC か）で同じか。今回読んだ Drizzle のページは RC を前提にしている。
- 【事実】Prisma の D1 対応は **Preview**。`@prisma/adapter-d1`（npm 7.10.1）。**D1 アダプタではトランザクションが無視され個別のクエリとして実行される**と明記。prisma 本体の npm latest タグは `8.0.0-rc.43`（RC を指している）。（https://www.prisma.io/docs/orm/overview/databases/cloudflare-d1）
- 【事実】hazel（出典: https://zenn.dev/winebarrel/articles/a9859185e678b6 、確認日 2026-12-12）は SQLite 用の宣言的スキーマ管理ツールで、対象は SQLite ファイル。D1 への適用経路は確認できていない。`drizzle-kit push` はリモート D1 への反映に d1-http ドライバと API トークンが必要（https://orm.drizzle.team/docs/guides/d1-http-with-drizzle-kit）。いずれも決定により採らない。
- 【事実】sqldef には `sqlite3def` がある。（https://github.com/sqldef/sqldef）D1 対応は検索で確認できなかった。
- 【事実】現行は `prisma migrate` を使わず、`db/migrate` が `prisma migrate diff` で `db/schema.sql` を作り `psqldef` で適用。本番適用は手動（`deploy.sh` の psqldef はコメントアウト、sqldef/sqldef#451）。（棚卸し 4.6、`CLAUDE.md`）

### 推奨: 案 B（Drizzle のスキーマ → `drizzle-kit generate` で連番 SQL → `wrangler d1 migrations apply` で適用）。psqldef は廃止

理由:

- ユーザーの決定（Cloudflare の標準方式、連番ファイルを許容）に合う。適用と記録（`d1_migrations`）は wrangler が持ち、ローカル（`--local`）とリモート（`--remote`）を同じ手順で扱える。
- **Drizzle を併用する理由は、型とクエリビルダー**。【事実】テーブル定義から行の型を `$inferSelect` / `$inferInsert` で得られ、`drizzle-orm/d1` で D1 バインディングにクエリを書ける。案 A（SQL 手書きのみ）では、TypeScript の型を別に用意する方法を決める必要がある（【未確認】公式の型生成手段は今回確認していない）。
- **連番 SQL の生成方法**: Drizzle の TypeScript スキーマ（`src/db/schema.ts` など）を正とし、`drizzle-kit generate` で差分 SQL を生成する。【事実】CF Docs は Drizzle の場合 `wrangler d1 migrations create` ではなく `drizzle-kit generate` を使うよう記載し、生成物のサブディレクトリ形式は `migrations_pattern` で拾う。【私見】`drizzle-kit` は**生成だけ**に使い、適用（`drizzle-kit migrate` / `push`）には使わない。これで適用経路が wrangler の 1 系統になり、drizzle-kit に D1 の API トークンを渡す必要もない（【未確認】生成だけなら `d1-http` の認証情報が不要か。P1 で確かめる）。
- 生成された SQL も Git で管理し、レビューで中身を読む。SQLite で `ALTER` できない変更や、データの移し替えが要る変更は `drizzle-kit generate --custom` の空ファイルに手で書く。
- Prisma は Preview で、トランザクションが無視される点がリスク（案 C 不採用）。psqldef は PostgreSQL 用なので D1 では使えない。hazel・`drizzle-kit push`・`sqlite3def` は宣言的方式で、決定により採らない。

### リスク

- **ロールバック（down）が無い**。【事実】wrangler は失敗したマイグレーションだけを戻し、適用済みのものを取り消すコマンドは無い。【私見】取り消しは「逆向きの変更を新しい連番マイグレーションとして足す」で行う。本番で壊した場合の最後の手段は Time Travel（Free 7 日 / Paid 30 日）による復元。
- **生成 SQL と wrangler の形式の整合**: 生成物のフォルダ形式は Drizzle のバージョンで違う可能性がある（【未確認】）。P1 の最初に、固定するバージョンで生成し、`migrations_pattern` で `wrangler d1 migrations list --local` に載ることを確かめる。
- **SQLite の `ALTER` の制約**: 【私見】列の型変更などはテーブルの再作成になり、生成 SQL がテーブルを作り直す形になりうる。FK を持つ `Page` / `Account` のデータ保持を、ローカルで本番データのコピーに当てて確かめてから本番に適用する。
- Drizzle は 1.0 が RC で、0.x からの破壊的変更がありうる。バージョンを固定する。
- 【事実】`cf` CLI は CF Docs で beta、一部作業はまだ Wrangler が必要。（https://developers.cloudflare.com/cf/wrangler/）CF Docs は新規プロジェクトに `cf` を勧めるが、`cf d1 migrations` は `wrangler d1 migrations` と記録テーブル・順序が互換と記載。【私見】この計画では Wrangler を使う。

### ユーザーに決めてほしい点

- なし（決定事項 3 は決定済み: `wrangler d1 migrations` の連番方式。psqldef は廃止）。Drizzle を併用する（型・クエリビルダー、連番 SQL の生成）ことに異論があれば指摘してほしい。

---

## 論点4. デプロイ先

### 選択肢

| 案 | 概要 |
|---|---|
| A. Workers + Static Assets（Free で始め、Paid の要否は運用後に判断） | 1 つの Worker が全リクエストを処理し、静的ファイルは Static Assets から配信 |
| B. Vercel に残し、DB だけ D1 | Vercel から D1 を使う |

### 確認済みの根拠

- 【事実】Workers の制限（https://developers.cloudflare.com/workers/platform/limits/、https://developers.cloudflare.com/workers/platform/pricing/）:

  | 項目 | Free | Paid |
  |---|---|---|
  | CPU 時間/リクエスト | **10 ms** | 既定 30 秒、最大 5 分 |
  | サブリクエスト/リクエスト | 50 | 10,000（最大 1,000 万） |
  | スクリプトサイズ | 64 MiB（圧縮後の上限なし） | 同左 |
  | 同時の外向き接続 | 6 | 6 |
  | リクエスト数 | 10 万/日 | 月 1,000 万込み |
  | 料金 | 無料 | $5/月（CPU 月 3,000 万 ms 込み） |

  静的アセットへのリクエストは無料・無制限。メモリは 128 MB/isolate。
- 【事実】**D1 は Workers Free でも使える**。D1 の FAQ に "Yes, the Workers Free plan will always include the ability to prototype and experiment with D1 for free." とある。D1 の無料枠と料金（https://developers.cloudflare.com/d1/platform/limits/ 、https://developers.cloudflare.com/workers/platform/pricing/）:

  | 項目 | Free | Paid |
  |---|---|---|
  | 読み取り行 | 500 万行/日 | 月 250 億行まで込み、超過 $0.001/百万行 |
  | 書き込み行 | 10 万行/日 | 月 5,000 万行まで込み、超過 $1.00/百万行 |
  | ストレージ（アカウント全体） | 5 GB | 最初の 5 GB まで込み、超過 $0.75/GB-月（上限 1 TB） |
  | 1 DB あたりのサイズ上限 | 500 MB | 10 GB |
  | DB 数 | 10 | 10 万個まで込み、追加 $0.10/DB-月 |

  - 【事実】Free で日次の上限に達すると、その日は D1 へのクエリが失敗する。
  - 【事実】ストレージ 5 GB（Free）はアカウント全体の枠で、1 DB の上限 500 MB（Free）とは別（https://developers.cloudflare.com/d1/platform/limits/ 、確認日 2026-12-12。論点2）。
- **既存の Cloudflare 資源**: 【事実】既存の Workers が 16 本（`*-morishin-me` 等）、D1 が 3 つ（`reading-list-dev`、`reading-list-local`、`cloudflare-pages-d1-hono-db`）ある。（Cloudflare コネクタ、2026-12-12）【私見】Workers のリクエスト数（Free は 10 万/日）はアカウント全体で数えられる可能性があり、既存 16 本の利用量次第で余裕が変わる。D1 の DB 数（Free 10）は既存 3 つ + 新規で収まる見込み（論点2）。
- 【事実】`fetch` の `redirect: 'manual'` で 3xx をそのまま受け取れ、各ホップがサブリクエスト 1 回。最大 20 回追跡 + 最終取得で 21 回となり、Free の 50 の範囲内。（https://developers.cloudflare.com/workers/runtime-apis/fetch/）
- 【事実】Workers Cache: Worker の応答をエッジにキャッシュし、ヒット時は Worker を実行しない。`Set-Cookie` / `Authorization` があると自動でバイパス。`Vary` に挙げたヘッダーの値ごとに別バリアントを保存。（https://developers.cloudflare.com/workers/cache/）【未確認】GA / beta の状態、キャッシュキーのカスタマイズ可否。
- 【事実】Vercel Hobby は無料、Active CPU 4 時間/月、関数呼び出し 100 万/月など。超過すると最大 30 日使えなくなる。（https://vercel.com/docs/plans/hobby、2026-11-12 更新）
- 【未確認】現在の Cloudflare アカウントの Workers プラン（Free / Paid）と、Vercel チームのプラン。
- **【事実（計測）】ページ情報の解析の CPU 時間**（Workers Free、公開サイト 22 件 × 2 回 = 44 件。計測用 Worker `atodeyomu-cpu-probe` で測定し、測定後に削除済み。計測ログ: `/private/tmp/claude-501/s/991547921224/scratchpad/cpu-probe/` の `results.jsonl`・`both.jsonl`・`tail.jsonl`）:

  | 実装 | CPU 時間 中央値 | 最大 | 10 ms 超え | 制限超過 |
  |---|---|---|---|---|
  | HTMLRewriter | 2.5 ms | 32 ms | 44 件中 4 件 | 0 件 |
  | happy-dom | 39 ms | 1,413 ms | 44 件中 32 件 | 0 件 |

  - happy-dom は 2〜3 MB のページで 1.1〜1.4 秒かかった。
  - Free プランでは、約 1.9 秒の CPU 使用で制限（`exceededCpu`）に達した。公式の 10 ms とは一致しない（猶予がある）。
  - 抜き出した値（`title` / `description` / `image` / `icon` 等）の一致は 80 項目中 79 件。不一致は example.com の icon の `data:,` の扱いのみ。
  - HTMLRewriter の `getAttribute` は文字参照（`&amp;` など）を解読しない。自前で解読する処理が要る。
  - happy-dom は Workers でそのまま動かない（`node:vm` を使うため）。動かすには差し替えが要る。
  - 壁時計の時間は CPU 時間の近似にならない（大半が通信待ち）。CPU 時間は Workers のログ（`tail`）で見る。

### 推奨: 案 A（Workers + Static Assets）。**Workers Free で始める。ページ情報の解析は HTMLRewriter で実装し、CPU は 10 ms 以内に収まる見込み。Paid の要否は運用後に判断する**

理由:

- 動機3（エッジで速く）を満たすのはこちら。案 B では D1 へのアクセスが Vercel（`hnd1`）から外部 API 経由になり、【私見】むしろ遅くなる可能性がある。
- **「Paid 前提」は取り下げる**。D1 は Free でも使え、このアプリの規模なら D1 の日次の無料枠に収まる見込み（【私見】。本番の行数は【未確認】、論点11）。
- **CPU 時間は計測済み**（上記【事実（計測）】）。HTMLRewriter なら中央値 2.5 ms で、10 ms を超えたのは 44 件中 4 件（最大 32 ms）。【私見】現状の猶予（約 1.9 秒）の下では制限に当たらない。ただし猶予が無くなれば、10 ms を超えたこれらのページは失敗しうる。猶予の幅は将来変わりうるので、**公式の 10 ms を前提に設計する**（解析対象のサイズ上限など。ただしサイズ上限は仕様変更になりうるので決定事項 7 と合わせて決める）。happy-dom は中央値でも 10 ms を超え、Workers で動かすにも差し替えが要るので採らない。
- 【未確認】猶予の幅が今後どう変わるか。Paid にする判断基準（例: `exceededCpu` によるページ追加の失敗が運用で観測されたら、など。基準は運用開始前に決める）。
- 【私見】公開ページ（`/{userName}`、RSS）の匿名アクセスを Workers Cache でエッジから返すと、動機3 の効果が最も出やすい。ログイン中は Cookie があるので自動でバイパスされ、都合がよい。

### リスク

- **ページ情報取得の移植**:
  - **決定: HTMLRewriter で実装する。happy-dom は使わない**（ユーザー決定）。【事実（計測）】happy-dom（npm latest `21.0.4`）は `node:vm` を使うため Workers でそのまま動かず、動かしても CPU 時間が大きい（上記）。【事実】HTMLRewriter はセレクタ（属性セレクタ、子 `E > F` など）に対応し、テキストは分割されて届くので連結が必要。（https://developers.cloudflare.com/workers/runtime-apis/html-rewriter/）
  - 【事実（計測）】HTMLRewriter の `getAttribute` は文字参照を解読しないので、自前で解読する。抽出結果は happy-dom と 80 項目中 79 件で一致し、不一致は `data:,` の icon の扱いのみ。
  - 【私見】現行の細かい挙動（`head > title` を優先、`<title>` が空なら og:title に fallback しない、`meta` 属性の大文字小文字を区別、`link[rel="icon"]` は完全一致など、棚卸し 7.3）はトークン API の応答に出るので、既存実装と同じ入力で結果を比べて合わせる必要がある。
  - 【未確認】Workers での `Headers.getSetCookie()` の対応。CF Docs に記載があるのは `headers.getAll('Set-Cookie')`。現行のリダイレクト中の Cookie 引き継ぎ（棚卸し 7.2）を再現するのに必要。
- Workers Cache で公開ページをキャッシュする場合、HTML の言語が `Accept-Language` で変わる。【私見】`Vary: Accept-Language` だとバリアントが大量にできる。`ja` / `default` に正規化してキーにしたいが、キーのカスタマイズ可否は【未確認】。最初はキャッシュなしで出し、後から足すのが安全。
- 【未確認】Cloudflare が `Accept-Language` を書き換えないこと（`Accept-Language` が無いと `ja` にする現行ロジックの前提）。
- Free で運用する場合: 【事実】D1 の日次上限（書き込み 10 万行/日など）に達するとその日のクエリが失敗する。【私見】通常の利用では届かないが、データ移行の一括投入では行数次第で届きうる（02 の 5.1）。

### ユーザーに決めてほしい点

- Workers は Free で始め、計測結果に基づき Paid（$5/月）の要否を運用後に判断する。（決定事項 4）

---

## 論点5. 認証

### 選択肢

| 案 | 概要 |
|---|---|
| A. Better Auth | Google プロバイダ、D1 に保存 |
| B. Auth.js（NextAuth v4/v5）を続ける | フレームワークを Next.js のままにする場合のみ現実的 |
| C. 自前実装 | Google OAuth + DB セッションを自分で書く |
| D. Cloudflare Access | ポリシーでアクセス制御 |

### 確認済みの根拠

- 【事実】Better Auth: npm latest `1.7.30`（2026-12-07）。`betterAuth({ database: env.DB })` と D1 バインディングを直接渡す例がある（検索結果の抜粋で、原文全体は未確認）。コアテーブルは `user`, `session`, `account`, `verification`。`modelName` / `fields` でテーブル名・列名を変えられ、`additionalFields` で独自の列を追加できる（`input: false` でクライアントからの入力を禁止）。Cookie は `<prefix>.session_token`（既定 prefix `better-auth`、`advanced.cookiePrefix` で変更可）。（https://better-auth.com/docs/concepts/database、https://better-auth.com/docs/concepts/cookies）
- 【事実】Auth.js は 2025-09-26 に Better Auth チームの管理下に入った。v4 / v5 ともセキュリティ修正は継続、新規には Better Auth を推奨。（https://github.com/nextauthjs/next-auth/discussions/13252）
- 【事実】Better Auth の Auth.js 移行ガイドの対応: Session は `sessionToken` → `token`、`expires` → `expiresAt`。Account は `provider` → `providerId`、`providerAccountId` → `accountId`、camelCase 化、別途 `id` が必要。`emailVerified` は timestamp → boolean。**既存セッションを維持できるかの記載はない**。（https://better-auth.com/docs/guides/next-auth-migration-guide）
- 【事実】既存の `Account` は `id` 列が無く PK が `(provider, providerAccountId)`、`Session` は PK が無い。（棚卸し 4.2・4.3）
- 【事実】Cloudflare Access は既定拒否のポリシーでアクセスを制御する仕組みで、例は社員・契約者向け。（https://developers.cloudflare.com/cloudflare-one/access-controls/policies/）
- 【事実】`personalAccessToken` は `User` の列（40 文字 hex、平文、ユニーク制約なし）で、認証ライブラリとは無関係。（棚卸し 4.1）
- 【事実】既存の Cookie 名（production）は `__Secure-next-auth.session-token` など。（棚卸し 10 章）
- 【未確認】Better Auth の session_token の署名方式と DB 上の保存形式。既存の NextAuth の sessionToken を移して、既存 Cookie で認証を通せるか。

### 推奨: 案 A（Better Auth）。トークン API は認証ライブラリを通さず自前で照合する

- **ユーザーと Google アカウントの紐付け**: `User.id` と Google の `sub`（`Account.providerAccountId`）を列名を変えて移す。【私見】同じ Google アカウントで再ログインすれば同じ User に紐付く。
- **個人アクセストークン（最優先）**:
  - `User.personalAccessToken` の値をそのまま移す。iOS ショートカット等の設定変更は不要。
  - トークン API は現行の挙動を**そのまま再現**する（棚卸し 5 章）。具体的には: 最初の `"Bearer "` を除去するだけの抽出、ユーザー不在は 404・不一致は 401（空ボディ）、取得失敗は 500 `Failed to fetch the page`、成功は既存・新規とも 201 で `{ id, url, title, description, image, createdAt }` をインデント 2 の JSON で返す、upsert で `createdAt` 更新・`readAt = null`。
  - 【私見】Better Auth の中では `additionalFields`（`input: false`）で持つか、別テーブルにする。どちらでも照合は自前のコードで行う。
  - 再生成（`requestAccessTokenRotate`）とダイアログ表示も同じ動きにする。
- **既存セッション**: 【私見】Cookie 名と署名方式が変わるため、**移行時に全員ログアウトになる前提**で進める。どうしても維持したい場合は、旧 Cookie を読んで新セッションを発行する移行用処理を一定期間置く方法が考えられるが未検証。
- 案 C を採らない理由: 【私見】PKCE / state / nonce を自分で持つことになる。案 D はコンシューマー向けのログインとしては想定外と読めるため不採用。

### リスク

- Google OAuth のリダイレクト URI: ドメインが同じでも、コールバックのパスが変わるなら Google Cloud Console への追加が必要。Better Auth のパスは今回確認していない（【未確認】）。
- `session` に載せていた `private`, `registerCompleted`, `personalAccessToken` などを、新しい方式でどう画面に渡すか設計が要る。
- `/welcome` の初回登録の流れ（メールのローカル部から名前を作る、`welcome` を禁止名にする、40 文字 hex のトークンを生成する）を Better Auth のフックで再現する必要がある。

### ユーザーに決めてほしい点

- 移行時に全ユーザーが再ログインになることを許容するか。（決定事項 5）
- トークン API の既存の緩い挙動（`Bearer ` 無しでも通る、404/401 でユーザーの存在が判別できる、定数時間比較でない）をそのまま残すか。推奨は「残す」（外部クライアントの実装が見えないため）。（決定事項 6）
- `PageInfo` にタイムアウト・サイズ上限・SSRF 対策を足すか。【事実】現行はいずれも無い（棚卸し 7.1）。足すのは仕様変更。（決定事項 7）

---

## 論点6. 画像保存

### 選択肢

| 案 | 概要 |
|---|---|
| A. R2（カスタムドメインで公開） | アップロード先を R2 に替える |
| B. Vercel Blob を使い続ける | Workers から Vercel Blob を呼ぶ |
| C. アップロード機能をやめる | Google のプロフィール画像だけにする |

### 確認済みの根拠

- 【事実】本番の Vercel Blob: store `atodeyomu-blob`、region `iad1`、access `public`、**オブジェクト 1 件、合計約 2.36 MB**。（Vercel コネクタ）
- 【事実】R2 Standard: $0.0185/GB-月（新規の従量課金は 2027-01-01 以降この価格）、無料枠 10 GB-月・Class A 100 万/月・Class B 1,000 万/月。**egress は無料**。（https://developers.cloudflare.com/r2/pricing/）
- 【事実】本番の公開配信はカスタムドメイン（同じアカウントのゾーンが必要）。`r2.dev` はレート制限ありで開発用。（https://developers.cloudflare.com/r2/buckets/public-buckets/）
- 【事実】`morishin.me` ゾーンは既に Cloudflare 上で active。（Cloudflare コネクタ）
- 【事実】`User.image` には Google のプロフィール画像 URL と Blob の URL が混在しうる。古い Blob を削除するコードは無い。（棚卸し 3.6）
- 【未確認】R2 バケット一覧（API トークンの権限不足）。現在の Blob 1 件がどのユーザーの画像か。

### 推奨: 案 A（R2 + カスタムドメイン）

- 【私見】対象は 1 件なので、手動で R2 にコピーし、該当する `User.image` の URL を書き換えるだけで済む。
- 動機（Cloudflare に寄せる）に合い、無料枠に収まる見込み。
- 新しい実装では、画像の形式・サイズの検証と古い画像の削除を足すのが望ましい（【事実】現行は検証も削除も無い。足すかは任意）。

### リスク

- アップロードの入口（現行は Server Action、`bodySizeLimit` 5mb）を Worker のルートとして作り直す必要がある。
- 未使用の `POST /api/users/[userName]/picture`（呼び出し元が見つからない、棚卸し 2.2）を移すかどうか。【私見】外部から使われている可能性は低いが、断定できない。

### ユーザーに決めてほしい点

- 画像の公開ホスト名（例: `img.atodeyomu.morishin.me`）と、アップロード機能自体を残すか（案 C にするか）。（決定事項 8）

---

## 論点7. データ移行（方針のみ。手順は 02）

### 移行対象の範囲

| データ | 扱い（推奨） |
|---|---|
| `User` | 全列を移す。`personalAccessToken` はそのまま（最重要）。`private` / `registerCompleted` は 0/1 に変換 |
| `Page` | 全列を移す。`(userId, url)` のユニーク制約を維持。`id` もそのまま |
| `Account` | Better Auth の形式に変換（`id` を新しく生成、列名を変更）。Google の `sub` を必ず移す |
| `Session` | 【私見】移さない（全員再ログインの前提。決定事項 5 による） |
| `VerificationToken` | 【私見】移さない（Google のみで使われていない可能性が高いが未確認） |
| Blob 画像 1 件 | R2 へ手動コピーし `User.image` を書き換え（論点6） |

### 確認済みの根拠

- 【事実】D1 へのインポートは `wrangler d1 execute <db> --remote --file=<file>.sql`（最大 5 GiB）。SQLite 方言の SQL が必要で、`BEGIN TRANSACTION` / `COMMIT` は削除、1 文 100 KB 以下。**PostgreSQL のデータは直接インポートできない**と明記。FK 違反は `PRAGMA defer_foreign_keys = true` で回避できる。（https://developers.cloudflare.com/d1/best-practices/import-export-data/）
- 【事実】Supabase Free はダッシュボードからバックアップをダウンロードできない。`pg_dump`（Direct / Session 接続）か `supabase db dump` で取り出すことになる。（Supabase Docs）
- 【事実】Supabase Free は 7 日間の低アクティビティで一時停止し、90 日以内なら復元できる。（Supabase Docs「Project Pausing」）
- 【事実】本番 DB の接続情報は Vercel の環境変数（`POSTGRES_URL_NON_POOLING` 等）にある。値は取得していない。
- 【未確認】本番の行数・データサイズ。`pg_dump` が Supabase Free に Direct 接続できるか（IPv6 の問題の有無）。

### 推奨方針

1. **移行作業の最初に、本番データを手元に取り出して保管する**（リハーサル用）。Free はバックアップをダウンロードできないので、自分で取り出したものが唯一の控えになる。
2. 変換スクリプトで SQLite 方言に変換し、ローカル D1 → 検証用の本番 D1 の順に投入して確認する。【私見】件数が少なければ、Node スクリプトで Postgres から読み出して SQL を作るほうが手間が少ない。
3. 切替直前に最終ダンプを取り、本番 D1 に投入してから DNS を切り替える（論点8）。スキーマは `wrangler d1 migrations apply --remote` で先に作り、既存データはマイグレーションファイルに含めず、別の手順（`wrangler d1 execute --remote --file`）で入れる（02 の 5 章）。
4. **切替後も最終ダンプは保管する**。【私見】切替後は Vercel からのアクセスが無くなり、Supabase は 7 日程度で一時停止する見込み。90 日以内なら復元できるが、それ以降の保証は無いので、ダンプを控えとして持っておく。

### リスク

- 日時の表現（`TIMESTAMP(3)`、タイムゾーン無し UTC）を TEXT（ISO 8601）か INTEGER（epoch ms）のどちらにするかで、スキーマと変換が変わる。【私見】1 つに統一する。スキーマの正は Drizzle の TypeScript 定義で、連番 SQL はそこから `drizzle-kit generate` で生成する（論点3）ので、Drizzle の列定義（例 `integer({ mode: 'timestamp_ms' })`）で表現を決めれば、生成される連番 SQL の列型もそれに従い、両者は矛盾しない。データ変換スクリプトの出力も同じ表現にそろえる。トークン API の `createdAt` は ISO 8601 文字列で返す必要がある（棚卸し 5.3）。
- 本番 DB に `db/schema.sql` に無い独自インデックスや差分がある可能性（棚卸し 13 章の 13）。

---

## 論点8. 移行の進め方（方針のみ。手順は 02）

### 選択肢

| 案 | 概要 |
|---|---|
| A. 一括切替 | 新環境を別ホスト名で検証 → 最終データを移して DNS 切替 |
| B. 並行運用（二重書き込み） | しばらく両方に書き込む |
| C. 段階移行（パス単位で振り分け） | 一部のパスだけ新環境へ |

### 推奨: 案 A（一括切替）

- 【私見】規模が小さく、二重書き込みや DB の同期は複雑さに見合わない。案 C は DB が 2 つに分かれるので不採用。
- 新環境は `*.workers.dev` か別のサブドメイン（例: `next.atodeyomu.morishin.me`）でデプロイし、本番データのコピーで検証する。
- **トークン API の無停止について**:
  - パス・トークン・レスポンスが同じなので、外部クライアントは設定変更なしで新環境に向く。
  - 切替時の書き込み停止の間に来たリクエストは失敗しうる。【私見】停止は「最終ダンプ → 投入 → DNS 切替」の短い時間に限られ、TTL を下げておけば数分程度と見込む（未計測）。
  - 最終ダンプ後、DNS が切り替わるまでに旧環境（Vercel）に書き込まれたページは新環境に移らない。【私見】切替後に旧 DB の差分ダンプを取り、最終ダンプとの**全テーブル・全列の差分**（追加・更新・削除）を取って拾う（02 の 6.2）。`Page` には `updatedAt` が無いので、`createdAt` だけでは既読化・削除を拾えない。
  - 切替前に、検証環境でトークン API の全ケース（成功・再追加・401・404・取得失敗）を、現行と同じ入力で比べる。
- **公開ページの URL**: 棚卸し 2.1・6 章の一覧（metadata、canonical、hreflang、robots、sitemap、RSS）をチェックリストにして新環境で突き合わせる。
- **既存の不具合的な挙動**: 【私見】まず同じ挙動で移し、直すなら移行後に別の変更として行う（移行中の差分の原因を切り分けやすくするため）。
- **切り戻し**: Custom Domain を外して CNAME を戻す（論点10）。そのため Vercel のデプロイと Supabase は一定期間残す。【私見】切り戻した場合、新環境で書き込まれたデータを旧 DB に戻す作業が必要になる。

### リスク

- テストスイートが無い（`CLAUDE.md`）。比較は手動か、移行用に一時的なスクリプトを書くことになる。
- Chrome 拡張・iOS ショートカットの実体がリポジトリに無く、どのフィールドを読むかは不明。レスポンスは全フィールドを同じ形で維持する。

### ユーザーに決めてほしい点

- 短い書き込み停止の許容と、切替の日時帯。（決定事項 9）
- Vercel と Supabase を残す期間。（決定事項 10）
- 既存の不具合的な挙動を引き継ぐか直すか。（決定事項 12）

---

## 論点9. アナリティクス・監視

### 選択肢

| 用途 | 案 |
|---|---|
| アクセス解析（Vercel Analytics の代替） | Cloudflare Web Analytics / 他サービス / なし |
| 速度計測（Speed Insights の代替） | Cloudflare Web Analytics / なし |
| エラー監視 | Workers Logs + Issues / Sentry（`@sentry/cloudflare`） |

### 確認済みの根拠

- 【事実】Cloudflare Web Analytics は無料。訪問者の個人データを収集しないと記載。JS ビーコンで計測。（https://developers.cloudflare.com/web-analytics/about/）【未確認】Core Web Vitals が取れるか、データ保持期間。
- 【事実】Workers Observability: Workers Logs（保持 7 日、`observability.enabled = true` と `head_sampling_rate` で設定）、Traces、Tail Workers、Logpush、Issues（失敗をグループ化して通知）、OpenTelemetry エクスポート。料金は取り込み量・保存量に基づき 2026-12-01 から適用。（https://developers.cloudflare.com/workers/observability/）【未確認】料金の金額。
- 【事実】`@sentry/cloudflare`（npm latest `11.27.0`）で Worker をラップできる。Hono 向けには `@sentry/hono`（v10.55.0〜）が推奨。（https://docs.sentry.io/platforms/javascript/guides/cloudflare/）
- 【事実】**Vercel の環境変数に `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`, `NEXT_PUBLIC_SENTRY_DSN` が残っている**（Sentry 統合が 2024-09 に追加）。ただしリポジトリ内に Sentry のコードは無い。経緯は不明。
- 【事実】現行は `<Analytics />` と `<SpeedInsights />` を `layout.tsx` に置いている。（棚卸し 8 章）

### 推奨

- アクセス解析と速度計測: Cloudflare Web Analytics。
- エラー監視: まず Workers Logs + Issues で始める。【私見】足りなければ、既存の Sentry 組織を `@sentry/hono` / `@sentry/cloudflare` で再利用する。
- 理由: 追加サービスなしで無料で始められ、動機（Cloudflare に寄せる）に合う。

### リスク

- Speed Insights と同じ指標（Core Web Vitals）が取れるかは【未確認】。
- Workers Logs の料金の金額が【未確認】。【私見】このアプリの規模では小さいと見るが、`head_sampling_rate` で調整できるようにしておく。

### ユーザーに決めてほしい点

- Sentry を使い続けるか。Vercel に残る `SENTRY_*` 変数をどうするか（Vercel を片付けるときに一緒に消すか）。（決定事項 11）

---

## 論点10. DNS/ドメイン

### 確認済みの根拠

- 【事実】`morishin.me` ゾーンは Cloudflare（Free プラン）。`atodeyomu.morishin.me` は **`CNAME cname.vercel-dns.com`、DNS only（proxied: false）、TTL Auto**。（Cloudflare コネクタ）
- 【事実】Cloudflare の TTL「Auto」は **300 秒**。（https://developers.cloudflare.com/dns/manage-dns-records/reference/ttl/）
- 【事実】**Workers の Custom Domain は、既存の CNAME があるホスト名には作成できない**。CNAME を削除してから追加する。証明書は自動発行（追加料金なし）。Custom Domain はホスト名の全パスを Worker に送る。（https://developers.cloudflare.com/workers/configuration/routing/custom-domains/）
- 【事実】Vercel は DNS 切替の前に TTL を下げて古い TTL が切れるのを待つことを推奨。（Vercel Docs「Troubleshooting domains」）
- 【事実】Vercel のプロジェクトドメインは `atodeyomu.morishin.me` と `atodeyomu.vercel.app`。
- 【未確認】CNAME 削除から Custom Domain 作成・証明書発行までのダウンタイムの長さ。

### 推奨の順序

1. 新環境を別ホスト名で検証（論点8）。
2. `atodeyomu.morishin.me` の CNAME の TTL を下げ、**少なくとも 300 秒（現行の TTL）待つ**。【私見】DNS only なら 60 秒程度に手動設定できるはず（未確認）。
3. アクセスが少ない時間帯に、**CNAME を削除 → 直後に Workers Custom Domain を追加**。
4. 証明書の発行と疎通を確認（トークン API、公開ページ、ログイン）。
5. Vercel 側からドメインを外すのは、切り戻し期間が終わってから。

- 切り戻し: Custom Domain を外して CNAME（`cname.vercel-dns.com`）を戻す。
- 【私見】画像用のサブドメイン（論点6）は既存レコードと衝突しないので、事前に作っておける。

### リスク

- CNAME 削除から証明書発行までの間、HTTPS で到達できない時間がありうる。トークン API がこの間失敗する。
- Google OAuth のリダイレクト URI は、ドメインが同じでもパスが変われば追加が必要（論点5）。

### ユーザーに決めてほしい点

- 切替の日時帯。（決定事項 9 に含む）

---

## 論点11. 既存データの確認事項

### 確認済みの根拠

- 【事実】Vercel プロジェクト `atodeyomu` に、Supabase 統合の storage store（name `atodeyomu`）が接続されている。metadata は `region: hnd1`、「Supabase Free Plan」（500 MB DB）。統合が注入する変数は `POSTGRES_URL`, `POSTGRES_PRISMA_URL`, `POSTGRES_URL_NON_POOLING` など（production のみ）。（Vercel コネクタ）
- 【事実】アプリが使う `DATABASE_URL` / `DIRECT_URL` は手動で設定された別の変数（development / preview / production すべて）。
- 【事実】Supabase コネクタからは本番プロジェクトを読めなかった（`list_projects` は空、project ref 指定は権限エラー）。
- 【事実】リポジトリ内に Supabase への言及は無い。（棚卸し 8 章）

### 未確認のまま残っていること

- **本番 DB が Vercel Marketplace 経由の Supabase Free であること自体は確認済みだが、アプリが実際に使う `DATABASE_URL` の接続先がその Supabase と同じかは未確認**（値を復号していない）。【私見】同じである可能性が高い。
- 本番のテーブル構成・行数・データサイズ。
- 本番 DB に `db/schema.sql` と違う独自のインデックスや列があるか。
- 本番 Supabase 側の実際のリージョン（Vercel 側の metadata は `hnd1`）。

### 推奨

- 移行作業（論点7 の最初の取り出し）の前に、ユーザーが Vercel のダッシュボードで `DATABASE_URL` の接続先ホストが Marketplace の Supabase と同じかを確認する。
- 行数・サイズを確認する（`SELECT count(*)` 程度）。D1 の制限（【事実】1 DB あたりのサイズ上限は Free 500 MB / Paid 10 GB、アカウント全体のストレージは Free 5 GB。論点2）に収まるか、変換方法（一括か分割か）の判断に使う。

### ユーザーに決めてほしい点

- 上記の確認を行い、結果を教えてほしい（または読み取り権限を用意してほしい）。（決定事項 13）

---

## 論点12. CSS / スタイリング

### 選択肢

| 案 | 概要 |
|---|---|
| A. 通常の CSS（CSS 変数） | 手書きの CSS ファイルを Static Assets に置き、色・余白などは CSS 変数で定義する。ビルド工程なし |
| B. Panda CSS を残す | `panda codegen` / PostCSS で CSS を生成する。Park UI の preset のトークンも引き継げる |
| C. Tailwind CSS | ユーティリティクラスで書き、ビルドで CSS を生成する |

### 確認済みの根拠

- 【事実】現行のスタイリングは Panda CSS + Park UI preset。`styled-system/` は `npm run prepare`（`panda codegen`）で生成する。（棚卸し 1 章、`CLAUDE.md`）
- 【事実】`panda.config.ts` は presets に `@pandacss/preset-base` と `@park-ui/panda-preset`、`jsxFramework: "react"` を指定。`package.json` は `@pandacss/dev ^0.45.1`、`@park-ui/panda-preset ^0.42.0`、`@park-ui/cli ^0.9.0`。（リポジトリ、2026-12-12）
- 【事実】`park-ui.json` は `jsFramework: "react"`。生成コンポーネント（`src/components/park-ui/**`）は `@ark-ui/react` を import している。（リポジトリ、2026-12-12）
- 【私見】Park UI は React などのフレームワーク向けのコンポーネント集で、`hono/jsx` では使えない（Park UI の公式の対応範囲は今回確認していない）。
- 【事実】Workers の Static Assets への静的ファイルのリクエストは無料・無制限。（論点4）

### 推奨: 案 A（通常の CSS。CSS 変数、Static Assets 配信、`prefers-color-scheme` でダークモード）。ユーザー決定済み

理由:

- 【私見】ビルド工程が無いので、`wrangler dev` だけで開発でき、CSS の生成忘れや生成物の差分が起きない。動機1（ローカル開発を楽にする）と方向が同じ。
- 【私見】Park UI のコンポーネントは使えない（上記）ので、案 B で Panda を残しても得られるのはトークンとユーティリティだけ。トークン（色・余白など）は CSS 変数に移せば足りる。
- 【私見】画面は少なく（論点1）、CSS の量も小さい見込み。案 C（Tailwind）はビルド工程が要り、決定の方針（ビルド工程を持ち込まない）に合わない。
- ダークモードは `prefers-color-scheme` で、CSS 変数の値を切り替える（ユーザー決定）。

#### 組み方（2026-12-12 に合意）

- **基本はプレーン CSS とブラウザ標準**。ダイアログは `<dialog>`、ポップオーバーは `popover`、フォーカス表示は `:focus-visible`、入場アニメーションは `@starting-style`、ページ遷移は View Transitions（htmx 4 との組み合わせは実装前に確認）。
- **足りない部品だけ headless な状態機械（Zag.js）を個別に追加する**（コンボボックス、キーボード操作のあるメニュー、矢印キーで移動するタブなど）。全体には入れない。
- **`@layer` で順序を固定する**: `reset, tokens, base, layout, components, pages, utilities`。
- **値はトークンに集約する**: 色・余白・角丸・影・時間は CSS 変数。色は oklch、ライトとダークは `light-dark()` で定義する。派生色は `color-mix()`。
- **状態は疑似クラスと属性で表す**（`:focus-visible`、`:disabled`、`[aria-busy]`、`:user-invalid`）。
- **レイアウトはコンテナクエリと論理プロパティ**（`margin-inline` など）で、日本語と英語の両方で崩れにくくする。
- **動きは `transform` と `opacity` だけ**。`prefers-reduced-motion` で止める。
- **見た目の品質は Park UI の値を移すことで取る**: Panda preset のトークン（色・角丸・余白・影）を `tokens.css` に写し、部品ごとに通常・hover・focus・disabled の状態を揃える。ライブラリ本体は入れない。
- **ファイル構成**（ビルドなし）: `app.css`（エントリ、`@import` と `@layer` の順序のみ）、`tokens.css`、`base.css`、`layout.css`、`components/*.css`、`pages/*.css`。

### リスク

- **見た目の差**: Park UI の見た目（ボタン、ダイアログ、タブ、トーストなど）は再現しない限り変わる。【私見】どこまで再現するかは画面の作業（03 の P3 以降）で決める。最低条件は、一覧・追加・既読・削除の操作が分かること（ユーザー決定）。
- **CSS の規模の管理**: ビルド工程やスコープの仕組みが無いので、クラス名の衝突や使われない CSS が増えうる。【私見】ファイルを少数に保ち、色・余白は CSS 変数だけを使う、クラス名の付け方を P0 で決める、などで抑える。
- 【未確認】現行の画面がダークモードに対応しているか（Park UI preset のトークンにダーク用の値があるか、`src` に切替の処理があるかは詳しく見ていない）。新実装では `prefers-color-scheme` で対応する（ユーザー決定）ので、現行と挙動が変わる可能性がある。
- 【私見】キャッシュ: CSS を変えたのにブラウザに古いものが残る場合がある。ファイル名やクエリにバージョンを付けるかは P0 で決める。

### ユーザーに決めてほしい点

- なし（決定事項 14 は決定済み）。見た目の再現範囲は P3 以降で決める（03）。

---

## 付録. 未確認として残した項目（一覧）

1. vinext の成熟度（CF Docs は beta、ブログは 1.0 / production-ready、README は開発中。食い違い）
2. Worker サイズ上限の現行値（OpenNext は Free 3 MiB / Paid 10 MiB 圧縮後、CF Docs は 64 MiB 非圧縮・圧縮後制限なし。食い違い）
3. vinext で Panda CSS / Park UI / React Compiler が動くか（決定 14 により Panda CSS / Park UI は使わないので、案 C を選ぶ場合も確認が要るのは React Compiler のみ）
4. Hono 5 の `hono/jsx` の Workers での制約
5. D1 の `apac` hint の実際の配置先と、日本からの実測レイテンシ
6. D1 read replication の GA 状態
7. Workers Cache の GA 状態とキャッシュキーのカスタマイズ可否
8. Cloudflare が `Accept-Language` を書き換えないこと
9. （解消）happy-dom は Workers でそのまま動かない（`node:vm` を使うため）【事実（計測）】。HTMLRewriter で実装する決定により持ち込まない（論点4）
10. Workers での `Headers.getSetCookie()` の対応
11. （対象外）sqldef（`sqlite3def`）の D1 対応。決定 3（`wrangler d1 migrations`）により確認不要
12. （対象外）hazel を D1 に適用する経路。決定 3 により hazel は採らないため確認不要
13. Better Auth で NextAuth の既存セッションを維持できるか（署名方式・保存形式を含む）
14. Better Auth の OAuth コールバックのパス
15. Cloudflare の Workers プラン（Free / Paid）と Vercel チームのプラン
16. R2 バケットの既存状況（権限不足で一覧を取れず）
17. Cloudflare Web Analytics の Core Web Vitals 対応・保持期間
18. Workers Logs（Cloudflare Observability）の料金の金額
19. CNAME 削除から Custom Domain・証明書発行までのダウンタイム
20. `DATABASE_URL` の接続先が Marketplace の Supabase と同じか
21. 本番のテーブル構成・行数・データサイズ・独自インデックスの有無
22. `pg_dump` が Supabase Free に Direct 接続できるか（IPv6 の問題）、Supabase 側の実際のリージョン
23. SQLite の `DESC` での NULL の並び（一般的な仕様として記載したが出典未確認）
24. （解消）D1 の 1 DB あたりのサイズ上限は Free 500 MB / Paid 10 GB（https://developers.cloudflare.com/d1/platform/limits/ 、確認日 2026-12-12。論点2）
25. （解消）外部ページ解析の CPU 時間は計測済み【事実（計測）】: HTMLRewriter は中央値 2.5 ms・最大 32 ms、10 ms 超え 44 件中 4 件、制限超過 0 件（論点4）。残る未確認: Free の CPU 制限の猶予（計測では約 1.9 秒で `exceededCpu`）が将来変わるか、Paid にする判断基準
26. （対象外）`drizzle-kit push` のローカル D1 への適用方法など。決定 3 により `push` は使わないため確認不要
27. htmx 4 の「stable」表記の有無（4.x は 2027 年初頭まで npm の `next` タグ）
28. 既存の D1（`reading-list-*` など）の中身と、過去の試作との関係
29. Wrangler の `d1 migrations apply` / `list` で `--local` / `--remote` を省いたときの既定（確認したページに記載なし。常に明示する）
30. 固定する Drizzle のバージョンでの `drizzle-kit generate` の出力形式（フォルダ構成）と、`migrations_pattern` での `wrangler d1 migrations` との整合。生成だけなら D1 の認証情報が不要か（論点3）
31. Park UI が `hono/jsx` では使えないこと（【私見】。Park UI の公式の対応範囲は未確認。このリポジトリの生成物が `@ark-ui/react` に依存することは【事実】）。決定 14 で使わないため、結論には影響しない（論点12）
32. 現行の画面がダークモードに対応しているか（新実装は `prefers-color-scheme` で対応する。論点12）

---

## 実施結果（2026-12-13）

上の記述は計画時点のまま残す。実際に決まったこと・起きたことを書く。

### 決まったこと

- ドメインは `atodeyomu.morishin.me` のまま。新しい名前への移行はしない。
- セッションは移さない。既存ユーザーは Google で再ログインする（決定5のとおり）。
- サービス名: 日本語 UI は「あとで読む」に統一した。英語表記は「ato de yomu」のまま。英語表記を「Tsundoku」にする改名は保留（ドメイン `tsundoku.ing` は未購入）。
- Google OAuth は本番用のクライアントを新しく用意し、開発用（`atodeyomu-dev`）とは分けた。

### 実際の結果

- 本番: `https://atodeyomu.morishin.me`（Worker `atodeyomu-rebuild`、`--env production`、Custom Domain）。DNS は Cloudflare（ゾーン `morishin.me`）。旧 Vercel の CNAME は削除済み。旧アプリは本番では動いていない。
- データ: 旧 Supabase（`atodeyomu`）から本番 D1（`atodeyomu-rebuild`）へ移行済み。件数は user 38、account 38、page 401。Session は移していない。
- OAuth: 本番のクライアントの ID とシークレットを `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`（`wrangler secret put --env production`）で設定。redirect URI は `https://atodeyomu.morishin.me/api/auth/callback/google`。

### 未決・残り

- `rebuild/cloudflare` はまだ `main` にマージしていない（ユーザーの判断待ち）。
- 旧 Vercel プロジェクトの削除（ユーザーの判断）。
- 英語表記の名前（上記の保留）。
