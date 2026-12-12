# 02. データ移行と切替の計画書（ato de yomu → Cloudflare）

- 作成日: 2026-12-12
- 入力: `docs/rebuild/00-inventory.md`（棚卸し、以下「棚卸し」）、`docs/rebuild/01-decisions.md`（意思決定、以下「01」）、事実確認メモ（確認日 2026-12-12、以下「メモ」）、`prisma/schema.prisma`、`db/schema.sql`、`CLAUDE.md`
- 表記ルール:
  - **【事実】** 情報源で確認できたこと（出典を併記）
  - **【私見】** 推測・提案。検証していない
  - **【未確認】** 調べたが確認できなかったこと。末尾の第 11 章に番号（U-xx）で一覧する
  - **【要確認操作】** 本番データの読み出し・本番環境への書き込み・破壊的操作。**実行前に必ずユーザーの確認を取る**
- 前提（01 の推奨をそのまま採用。ユーザー未決のものは「前提」と書く）:
  - Hono + `hono/jsx` + htmx 4.x（4.0.2 に固定。ユーザー決定）、Workers + Static Assets（**Workers Free で始め、Paid の要否は運用後に判断する**。決定事項 4、ユーザー決定）。ページ情報の解析（`PageInfo`）は **HTMLRewriter で実装する**（happy-dom は使わない。ユーザー決定。01 論点4）。【事実（計測）】Free での CPU 時間は HTMLRewriter で中央値 2.5 ms・最大 32 ms、制限超過 0 件（01 論点4）
  - D1（location hint `apac`、read replication は無効で開始）、スキーマは `wrangler d1 migrations`（連番 SQL マイグレーション、Cloudflare 標準。決定事項 3、ユーザー決定）で適用。連番 SQL は Drizzle のスキーマから `drizzle-kit generate` で生成し Git で管理する。クエリは Drizzle
  - Better Auth（Google のみ、D1）。トークン API は認証ライブラリを通さず自前で照合
  - 画像は R2（既存 1 件を手動コピー）
  - 本番データは `pg_dump` 等で取り出して保管し、変換して D1 に投入
  - 別ホスト名で検証 → 短い書き込み停止を受け入れて一括切替。**二重書き込みはしない**
  - Vercel と Supabase は切り戻し用に一定期間残す
  - DNS は TTL を下げてから、CNAME 削除 → Workers Custom Domain 追加
  - CSS は通常の CSS（CSS 変数、Static Assets で配信、ビルド工程なし、`prefers-color-scheme` でダークモード）。Panda CSS / Park UI は使わない（決定事項 14、ユーザー決定）。データ移行・切替の手順には影響しない
- この文書に、個人情報（メールアドレス等）・秘密情報（トークン、シークレット、接続文字列の値）は書かない。手順でもそれらの値をチャットやリポジトリに残さない。

---

## 1. 目的と守る契約

### 1.1 目的

本番データ（Supabase の PostgreSQL と Vercel Blob）を欠損なく Cloudflare（D1 / R2）へ移し、`atodeyomu.morishin.me` を Vercel から Workers へ切り替える。その間、外部クライアント（iOS ショートカット、Chrome 拡張、Alfred、cURL、Android の PWA 共有）が**設定変更なしで**動き続けること。

### 1.2 守る契約

【事実】以下は棚卸しの第 2・5・6・11 章でソースから確認した現行の挙動。新環境で同じ結果を返すことを契約とする。

| 対象 | 契約 |
|---|---|
| トークン API `POST /api/users/{userName}/pages` | `Authorization` から最初の `"Bearer "` を除去した文字列を `User.personalAccessToken` と比較。処理順は「ユーザー検索 → トークン照合 → JSON 解析 → ページ取得 → `(userId, 最終URL)` で upsert」。成功は新規・再追加とも **201**、JSON（インデント 2）で `{ id, url, title, description, image, createdAt }`、`Content-Type: application/json`。ユーザー不在 **404**、トークン不一致・欠落 **401**（ボディ空）、ページ取得失敗 **500**（本文 `Failed to fetch the page`）。再追加時は `title/description/image` を上書き、`createdAt = 現在時刻`、`readAt = null` |
| `GET /api/users/{userName}/pages` | `?read=0|1&page=N&perPage=M`。200 で `{ "pages": [...], "totalCount": number }`。各 page は `id, userId, url, title, description, image, readAt, createdAt`（日時は ISO 文字列）。並びは `readAt desc, createdAt desc`。`perPage` は `[1, 100]` に丸め、**未指定は 1 件**。非公開ユーザーは本人以外 404 |
| PWA Share Target `POST /api/pages` | Cookie セッション必須。multipart の `url ?? text ?? title` を URL として保存し `/{name}?newPageAdded=1` へ redirect。未認証 401（本文なし）、文字列でない 400 `Invalid input`、取得失敗 400 `Failed to load page: {url}` |
| 公開ページ | `/{userName}`、`/{userName}?read=1`、`/en`、`/`。英数字・`_`・`-` 以外を含む名前やユーザー不在は 404、非公開ユーザーは本人以外 404。metadata（canonical、hreflang、robots、OG、RSS alternate）は棚卸し 6.2〜6.4 のとおり |
| RSS | `/{userName}/rss`（未読）、`?read=1`（既読）。全件、`readAt desc, createdAt desc`。非公開・不在は 404。`Content-Type: application/rss+xml; charset=utf-8` |
| `robots.txt` / `sitemap.xml` | 棚卸し 6.6・6.7 の内容。sitemap は公開かつ登録完了ユーザーの `/{name}`、`lastModified = User.updatedAt` |
| PWA | `/manifest.json` と `/manifest-ja.json`（`share_target` を含む）、`/sw.js`、アイコン類 |
| 言語判定 | `/en` 配下は英語、`Accept-Language` が無ければ `ja`、先頭タグが `ja` なら `ja`、それ以外は英語 |

- 【事実】iOS ショートカット・Chrome 拡張はリポジトリ外にあり、レスポンスのどのフィールドを読んでいるかは分からない（棚卸し 5.5）。**レスポンスはフィールド・形式・ステータスをすべて維持する**。
- 前提: 01 の決定事項 6（トークン API の緩い挙動を残す）は「残す」で進める。

### 1.3 互換性テスト項目

比較方法（【私見】）: **本番に書き込まずに比較する**ため、リハーサル用ダンプを手元の Docker PostgreSQL に復元し、既存の Next.js アプリ（このリポジトリの現行コード）をローカルで起動したものを「参照環境」とする。新環境（ローカル D1 または検証用ホスト）に同じダンプを変換して入れ、同じリクエストを両方に送って結果を比べる。ホスト名に依存する値（RSS の `site_url` など）はホスト名を置き換えて比べる。外部サイトの取得結果は時刻や取得元で変わりうるので、同じ時間帯に並べて取得する。

トークン API（`POST /api/users/{userName}/pages`）:

| # | ケース | 期待結果 |
|---|---|---|
| C-01 | 新規 URL、正しいトークン | 201、`application/json`、インデント 2、6 フィールドのみ（`userId` / `readAt` を含まない） |
| C-02 | 既読ページの URL を再追加 | 201、`createdAt` が更新、`id` は既存と同じ、GET で未読側の先頭に出る（`readAt = null`） |
| C-03 | リダイレクトする URL | `url` が最終 URL。複数ホップ・途中で Cookie を設定するサイトでも成功 |
| C-04 | `Authorization` 無し | 401、ボディ空 |
| C-05 | トークン違い | 401、ボディ空 |
| C-06 | `Bearer ` を付けずにトークンだけ送る | 現行どおり 201（決定事項 6 を「残す」にした場合） |
| C-07 | `bearer `（小文字） | 現行どおり 401 |
| C-08 | 存在しないユーザー名（トークンは任意） | 404。ボディと `Content-Type` は参照環境と比べる（現行は【未確認】U-18） |
| C-09 | ユーザー名の大文字小文字違い | 404（完全一致） |
| C-10 | 非公開ユーザー、正しいトークン | 201（`private` を見ない） |
| C-11 | 取得できない URL（存在しないホスト等） | 500、本文 `Failed to fetch the page` |
| C-12 | 不正な JSON / `url` 欠落 / `url` が数値 | 参照環境と同じステータス・本文（現行は【未確認】U-19） |
| C-13 | 4xx/5xx を返すページ | 現行どおりエラーページの title 等で 201（ステータスを見ない） |
| C-14 | `title` / `description` / `image` の抽出 | 代表 URL 群（og 有り/無し、`<title>` 空、`rel="shortcut icon"` のみ等）で参照環境と同じ値 |
| C-14a | 属性値に文字参照（`&amp;`、`&quot;`、数値参照など）を含むページ | 参照環境（happy-dom）と同じ、解読済みの値。【事実（計測）】HTMLRewriter の `getAttribute` は文字参照を解読しないので、自前の解読処理で合わせる（01 論点4） |
| C-14b | `link[rel="icon"]` の `href` が `data:` URL（例: `data:,`）のページ（og:image 無し） | 参照環境と同じ `image`。【事実（計測）】計測で唯一の不一致（80 項目中 79 件一致）が example.com の icon の `data:,` の扱いだった（01 論点4）。参照環境の値を確かめてから合わせる |
| C-15 | フラグメント付き URL | 参照環境と同じ保存 URL（現行の挙動は【未確認】） |

一覧 API（`GET /api/users/{userName}/pages`）:

| # | ケース | 期待結果 |
|---|---|---|
| C-21 | `read=0` / `read=1` / 未指定 / `read=abc` | 未読・既読の振り分けが参照環境と同じ |
| C-22 | `perPage` 未指定 / `0` / `20` / `101` / `abc` | 1 件 / 1 件 / 20 件 / 100 件 / 参照環境と同じ（現行は不明） |
| C-23 | `page` 未指定 / `2` / `abc` | 参照環境と同じページ |
| C-24 | 並び順 | 同じ `id` 列順（既読は `readAt desc, createdAt desc`、未読は `createdAt desc`） |
| C-25 | `totalCount` | 一致 |
| C-26 | 非公開ユーザーを本人以外・未ログインで取得 | 404 |
| C-27 | 日時の文字列形式 | `toISOString()` と同じ形式（ミリ秒 3 桁、`Z`） |

PWA Share Target（`POST /api/pages`）:

| # | ケース | 期待結果 |
|---|---|---|
| C-31 | 未ログイン | 401、本文なし |
| C-32 | ログイン済み、`url` に URL | `/{name}?newPageAdded=1` へ redirect（ステータスは参照環境と比べる。【未確認】U-20） |
| C-33 | `url` 無し・`text` に URL | 同上 |
| C-34 | 文字列でない入力 | 400 `Invalid input` |
| C-35 | 取得失敗 | 400 `Failed to load page: {url}` |

公開ページ・SEO・PWA:

| # | ケース | 期待結果 |
|---|---|---|
| C-41 | `/{公開ユーザー}`、`?read=1` | 200、1 ページ目 20 件の並び・件数バッジが一致 |
| C-42 | `/{非公開ユーザー}`（未ログイン・他人） | 404 |
| C-43 | `/{存在しない}`、`/a.b`（許可外文字） | 404 |
| C-44 | `<title>`、description、canonical、hreflang、robots、OG、RSS alternate | 参照環境と一致（ja / 英語の両方） |
| C-45 | `/{公開ユーザー}/rss`、`?read=1` | 200、`Content-Type` 一致、item の件数・順・`title/description/url/date` が一致。`guid` は参照環境と比べる（【未確認】U-21） |
| C-46 | `/{非公開ユーザー}/rss` | 404 |
| C-47 | `/robots.txt` | 内容が一致 |
| C-48 | `/sitemap.xml` | URL 集合と `lastModified` が一致 |
| C-49 | `/manifest.json`、`/manifest-ja.json`、`/sw.js`、アイコン、OG 画像 | 200、内容が一致 |
| C-50 | `Accept-Language` 無し / `ja` / `en-US` / `/en` | 言語が参照環境と一致 |
| C-51 | `/welcome` | `noindex, nofollow` |

---

## 2. 移行対象データ

### 2.1 一覧

| テーブル / データ | 移行方法 | 新環境での形 |
|---|---|---|
| `User` | 全行・全列を移す。`personalAccessToken` は値をそのまま（最重要） | アプリの User テーブル（Better Auth の user と兼ねるかは実装で決める。2.4 参照） |
| `Page` | 全行・全列を移す。`id` もそのまま | `Page` |
| `Account` | Better Auth の account 形式に変換して移す | Better Auth の `account` |
| `Session` | **移さない**（前提: 決定事項 5 で再ログインを許容） | — |
| `VerificationToken` | 移さない（行数だけ記録する） | — |
| Vercel Blob の画像（1 件） | R2 へ手動コピーする（切替前に必須）。`User.image` の URL の書き換えは 03 の P7 を終えている場合に行う（延期した場合は Blob の URL のまま。7 章の Go 条件） | R2 |

【事実】`Page.image` と Google のプロフィール画像 URL（`User.image` の多く）は外部 URL への参照であり、ファイル自体はこちらで持っていない（棚卸し 3.6・7.3）。移すのは URL 文字列だけ。

### 2.2 件数の確認方法

【要確認操作】本番 DB への読み取りクエリ。接続文字列を扱うため**ユーザー自身が実行する**。

```sql
SELECT 'User' AS t, count(*) FROM "User"
UNION ALL SELECT 'Page', count(*) FROM "Page"
UNION ALL SELECT 'Account', count(*) FROM "Account"
UNION ALL SELECT 'Session', count(*) FROM "Session"
UNION ALL SELECT 'VerificationToken', count(*) FROM "VerificationToken";
```

あわせて確認する値（いずれも読み取りのみ）:

- `SELECT pg_size_pretty(pg_database_size(current_database()));`（サイズ。【事実】D1 の 1 DB あたりのサイズ上限 Free 500 MB / Paid 10 GB と比べる。Free のストレージ 5 GB はアカウント全体の枠で、1 DB の上限とは別。出典 https://developers.cloudflare.com/d1/platform/limits/ 、確認日 2026-12-12。【私見】PostgreSQL と SQLite ではインデックス等の格納形式が違うので、値は目安。ローカル D1 に投入した後のサイズでも確かめる）
- `SELECT provider, count(*) FROM "Account" GROUP BY provider;`（`google` 以外が無いこと）
- `SELECT "userId", count(*) FROM "Account" GROUP BY "userId" HAVING count(*) > 1;`（1 ユーザー複数アカウントの有無）
- `SELECT count(*) FROM "User" WHERE "emailVerified" IS NOT NULL;`
- `SELECT count(*) FROM "User" WHERE name ~ '[^a-zA-Z0-9_-]';`（不具合 B-02 の該当数）
- `SELECT max(length(description)), max(length(title)), max(length(url)) FROM "Page";`（1 文 100 KB 制限の目安。2.3・第 5 章）
- `SELECT count(*) FROM "User" WHERE image NOT LIKE 'https://lh%' AND image IS NOT NULL;` などで Blob の URL を持つユーザーを特定する（Google の画像 URL のホスト名は実データで確認する。【未確認】U-22）
- `SELECT version();`（`pg_dump` のバージョン合わせ。【未確認】U-04）
- スキーマの実体: `pg_dump --schema-only` の結果と `db/schema.sql` の差分（独自インデックス・列の有無。【未確認】U-02）

### 2.3 キーと制約の扱い

| 項目 | 扱い |
|---|---|
| `User.id` | 【私見】**値を変えずに移す**。`Page.userId`、`Account.userId` の参照先なので、変えると全参照の書き換えが要る。形式は cuid（TEXT）。新規ユーザーの ID 生成方式が変わっても TEXT なので混在して問題ない |
| `User.name` | UNIQUE を維持。大文字小文字を区別した一致検索を維持（SQLite の既定比較が区別することは【未確認】U-07、検証項目 V-06） |
| `User.email` | UNIQUE を維持 |
| `Page.id` | 値を変えずに移す（トークン API の応答 `id` と画面の `pageId` に使われる） |
| `Page (userId, url)` | UNIQUE を維持（upsert のキー）。【事実】値は redirect 追跡後の最終 URL（棚卸し 10 章）。変換で URL を正規化（末尾スラッシュ、大文字小文字、エンコード）**しない**。正規化すると重複や別行扱いが起きる |
| FK `Page.userId` / `Account.userId` → `User.id` | `ON DELETE CASCADE` を維持（退会でページとアカウントが消える挙動）。`ON UPDATE CASCADE` は ID を変えない運用なので実害は無い見込み（D1 での扱いは【未確認】U-06） |

### 2.4 列ごとの扱い

`User`:

| 列 | 扱い |
|---|---|
| `id`, `name`, `email`, `image`, `personalAccessToken` | そのまま（`image` は、P7 を終えている場合に Blob の 1 件だけ R2 の URL に書き換え） |
| `emailVerified` | 【事実】Better Auth では timestamp → boolean（メモ 5 章）。【私見】`NOT NULL → 1`、`NULL → 0` に変換。元の日時は失うので、ダンプに残っていることを確認しておく |
| `private`, `registerCompleted` | BOOLEAN → INTEGER 0/1 |
| `createdAt` | そのまま（日時形式は第 3 章） |
| `updatedAt` | **そのまま移す**。【事実】`sitemap.xml` の `lastModified` に使われる（棚卸し 6.7）。【事実】Prisma の `@updatedAt` はアプリ側で設定していた（棚卸し 4.1）ので、新環境でもアプリが更新時に設定する |

- 【未確認】U-12: Better Auth がサインインのたびに `name` / `image` を Google のプロフィールで上書きするか。`User.name` はユーザー名（URL）なので、**上書きされると公開 URL が変わる**。Better Auth の `name` に別の列を割り当てる等の設計で避け、検証項目 V-08 で必ず確かめる。

`Page`:

| 列 | 扱い |
|---|---|
| `id`, `userId`, `url`, `title`, `description`, `image` | そのまま（文字列は加工しない） |
| `readAt` | NULL を保ったまま移す（NULL = 未読） |
| `createdAt` | そのまま。【事実】一覧の並び（`createdAt desc`）とトークン API の応答に使われる。移行で値が変わると、未読の並びと RSS の日付が変わる |

`Account`（【事実】Better Auth 移行ガイドの対応、メモ 5 章）:

| 旧 | 新 |
|---|---|
| （無し） | `id`: 新しく生成 |
| `userId` | `userId`（そのまま） |
| `provider` | `providerId`（`google`） |
| `providerAccountId` | `accountId`（Google の `sub`。**必ず移す**） |
| `refresh_token` / `access_token` / `id_token` / `expires_at` / `scope` | camelCase の列へ。【私見】再ログインで新しく発行されるので、**移さずに NULL で入れる案を推奨**（秘密情報の取り扱いを減らす）。再ログイン時に Better Auth がこれらを更新するかは【未確認】U-14。決定項目 N-06 |
| `type`, `token_type`, `session_state` | 削除（移行ガイドどおり） |
| `createdAt`, `updatedAt` | そのまま |

- 【未確認】U-11: 移した account（`providerId = google`, `accountId = sub`）があるとき、Better Auth の Google サインインが**既存の user に紐付くか**（新しい user を作らないか）。メールが一致する別 user がある場合の挙動も未確認。検証項目 V-07 で必ず確かめる。

### 2.5 `readAt` / `createdAt` の扱い

- 【事実】現行の upsert は再追加時に `createdAt` を現在時刻に、`readAt` を null にする（棚卸し 10 章）。新環境でも同じにする（移行データは触らない）。
- 移行時に `createdAt` / `readAt` を書き換えない。ミリ秒まで保つ（【事実】列は `TIMESTAMP(3)`）。
- タイムゾーン: 【事実】列はタイムゾーン無し、UTC 前提（棚卸し 4.6）。【私見】ダンプの値を UTC として解釈する。PostgreSQL の出力は小数秒の末尾の 0 を省くことがあるので、変換スクリプトは桁数の違いを受け付けるように書く（ミリ秒 3 桁に揃える）。

### 2.6 Session を引き継がない影響

前提: 決定事項 5 で「全員再ログイン」を許容する。

| 影響 | 内容 |
|---|---|
| Web のログイン状態 | 切替後、全ユーザーがログアウト状態になる。Google で再ログインが必要 |
| PWA の共有（`POST /api/pages`） | 【事実】Cookie セッション必須（棚卸し 3.2）。**再ログインするまで共有は 401 で失敗する**。Android のホーム画面に追加した PWA 側でも再ログインが要る |
| トークン API | 影響なし（`personalAccessToken` は `User` の列で、セッションと無関係。【事実】棚卸し 4.1） |
| 公開ページ・RSS | 影響なし（未ログインで見られる） |
| 非公開ユーザー本人 | 再ログインするまで自分のページが 404 に見える（本人判定ができないため） |
| 古い Cookie | 【私見】`__Secure-next-auth.*` はブラウザに残るが、新環境は読まないので害は無い。切り戻した場合は、期限内の旧 Cookie で旧環境にそのままログインできる見込み（旧 DB の Session は消さないため） |

【私見】ユーザーへの告知手段はリポジトリから見つからない。告知するかは決定項目 N-09。

---

## 3. 変換の方針（PostgreSQL → SQLite / D1）

| 項目 | PostgreSQL（現行） | D1 での扱い | 確度 |
|---|---|---|---|
| 文字列 | `TEXT` | `TEXT`。そのまま | 【事実】D1 の行・文字列の上限は 2 MB（メモ 2 章） |
| 日時 | `TIMESTAMP(3)`（UTC、タイムゾーン無し） | **INTEGER（epoch ミリ秒）を推奨**（前提。決定項目 N-01）。Drizzle の `integer({ mode: 'timestamp_ms' })` に合わせる。TEXT（ISO 8601）にする場合も、ミリ秒 3 桁・`Z` 付きに統一する | 【私見】（表現の選択肢はメモ 12 章の私見の節による。INTEGER 推奨も私見で、数値で並べられ、ミリ秒を正確に保てるため） |
| 真偽値 | `BOOLEAN` | `INTEGER` 0/1 | 【私見】（メモ 12 章の私見の節による） |
| 整数 | `INTEGER`（`Account.expires_at`） | `INTEGER` | 【私見】 |
| 既定値 `CURRENT_TIMESTAMP` | `createdAt` に設定 | 【私見】**使わない**。アプリ（Drizzle）で明示的に値を入れる。SQLite の `CURRENT_TIMESTAMP` は秒単位の文字列で、ミリ秒と形式が合わない見込み（【未確認】U-08） |
| `@updatedAt` / `cuid()` | Prisma 側で生成 | アプリ側で生成（現行も DB 側の既定値は無い。【事実】`db/schema.sql`） |
| PK / UNIQUE | `User_pkey`、`User_name_key`、`User_email_key`、`Page_pkey`、`Page_userId_url_key` | 同じ列に PK / UNIQUE INDEX を作る（Drizzle のスキーマに書き、`drizzle-kit generate` で生成した連番マイグレーションで作る。決定事項 3） | 【事実】`db/schema.sql` |
| FK | `ON DELETE CASCADE ON UPDATE CASCADE` | 同じ指定で作る。D1 で FK が既定で強制されるか、`ON UPDATE CASCADE` の扱いは【未確認】U-06。【事実】D1 は FK 違反の回避に `PRAGMA defer_foreign_keys = true` を案内している（メモ 12 章） |
| 追加インデックス | 無し（【事実】`db/schema.sql`）。本番に独自のものがあるかは【未確認】U-02 | 前提: 現行と同じく追加しない。一覧用インデックス（`userId, readAt, createdAt`）を足すかは決定項目 N-07 |
| `ORDER BY readAt DESC` | NULL が先頭（【事実】棚卸し 10 章の記述） | **【未確認】U-05**: SQLite は DESC で NULL を末尾にすると一般に言われるが出典未確認。D1 で `NULLS FIRST` が使えるかも未確認。【私見】未読・既読でクエリを分けているので実害は小さい見込みだが、検証項目 V-05 で並び順を参照環境と比べる |
| 比較・照合順序 | 既定（大文字小文字を区別） | SQLite の既定比較が区別すること、UNIQUE が大文字小文字違いを別値として扱うことは【未確認】U-07。検証項目 V-06 |
| 識別子の引用 | `"User"`、`"Page"` などの引用符付き | 【私見】テーブル名はスキーマ定義（Drizzle のスキーマ。決定事項 3）に従う。変換スクリプトの出力先テーブル名は実装の定義に合わせる |
| トランザクション | `prisma.$transaction` | 【事実】D1 は `BEGIN` / `COMMIT` を拒否し、`batch()` が atomic（メモ 2 章）。投入用 SQL からも `BEGIN` / `COMMIT` を除く（第 5 章） |
| SQL 文の長さ | 制限なし（実質） | 【事実】1 文 100 KB 以下、バインド変数 100 個/クエリ、列 100（メモ 2 章） |

文字列のエスケープ: 【私見】変換スクリプトは SQLite の文字列リテラル（`'` を `''` に）で出力し、手書きの置換は使わない。改行・絵文字・制御文字を含む `title` / `description` を含むデータで、往復（PostgreSQL → D1 → 照合）の一致を確かめる（V-02）。

---

## 4. 取り出しと保管

### 4.1 Supabase Free の制約

- 【事実】Free プランはダッシュボードからバックアップをダウンロードできない。`pg_dump`（Direct / Session 接続）か `supabase db dump` で自分で取り出す（メモ 12 章）。
- 【事実】Free は 7 日間の低アクティビティで一時停止し、90 日以内なら復元できる（メモ 0・3 章）。
- 【事実】Supabase コネクタからはこのプロジェクトを読めない（メモ 0 章）。取り出しはユーザーの手元から行う。
- 【私見】**自分で取り出したダンプが唯一の控え**になる。最初の作業として取り出す。

### 4.2 手順

すべて【要確認操作】（本番 DB への接続・読み出し）。接続文字列の値はユーザーが扱い、ファイルやチャットに残さない。

1. **接続先の確認**（決定事項 13）: Vercel のダッシュボードで、アプリが使う `DATABASE_URL` / `DIRECT_URL` の接続先ホストが、Vercel Marketplace の Supabase（store `atodeyomu`）と同じかを確認する。【未確認】U-01。違う場合は、その接続先を正として以降を進める（この計画の前提が崩れるので再検討）。
2. **接続方式の確認**: `pg_dump` は Direct 接続（`DIRECT_URL`、または統合の `POSTGRES_URL_NON_POOLING` に相当するもの）で行う。IPv6 の問題などで Direct に繋がらない場合は Session 接続を試す（【未確認】U-03）。
3. **バージョン確認**: `SELECT version();` を見て、同等以上の `pg_dump` クライアントを使う（【未確認】U-04）。
4. **取り出し**（3 種類を取る）:
   - (a) 完全なアーカイブ: `pg_dump -Fc`（カスタム形式）。切り戻しや PostgreSQL への復元用。【私見】Supabase 固有のスキーマも含まれるので、アプリのテーブルがある schema（`public` を想定、【未確認】U-02）を `-n` で指定したものも別に取る。
   - (b) スキーマのみ: `pg_dump --schema-only`。`db/schema.sql` との差分確認用。
   - (c) 変換の入力: テーブルごとに主キー順で CSV に出す（例: `psql` の `\copy (SELECT ... ORDER BY id) TO ... CSV HEADER`）。【私見】`pg_dump --data-only --inserts` を入力にしてもよいが、CSV のほうが変換スクリプトで扱いやすい。
5. **件数の記録**: 2.2 のクエリをダンプと同じ時刻に実行し、結果を記録する。
6. **チェックサム**: 各ファイルの SHA-256（`shasum -a 256`）を記録する。
7. **内容ハッシュ**（照合用）: 【私見】変換スクリプトとは別の小さなスクリプトで、各テーブルを主キー順に並べ、値を正規化（日時はミリ秒の epoch、真偽値は 0/1、NULL は明示的な印）した行の SHA-256 を取る。D1 側も同じ正規化で計算し、一致を見る（第 7 章）。

### 4.3 保管場所と世代管理

- ダンプには**メールアドレス、平文の `personalAccessToken`、OAuth トークン**が含まれる。【私見】リポジトリ（`docs/` を含む）に置かない。暗号化されたディスク上の、リポジトリ外のディレクトリに置く。保管場所は決定項目 N-02。
- 世代（【私見】）。名前は Cloudflare R2 や 03 のフェーズ（P0〜P8）と紛らわしくないよう、`D-` で始める:

| 世代 | 取得時期 | 用途 | 保持 |
|---|---|---|---|
| D-1 | 計画承認直後 | 最初の控え、変換スクリプトの開発、件数把握 | 最終ダンプ D-final の保持が終わるまで |
| D-2 | 切替リハーサル前 | 本番 D1 へのリハーサル投入、互換性テスト | D-final を取ったら削除してよい |
| D-final | 切替当日（書き込み停止の開始時） | 本番 D1 への最終投入、切り戻しの起点 | **長期保持**（切り戻し期間の終了後も、Supabase を消すなら無期限） |
| D-diff | 切替後（旧環境へのアクセスが止まってから） | 停止中に旧環境へ書かれた差分の確認 | D-final と同じ |

- 各世代に「取得日時（UTC）、件数、ファイルの SHA-256、内容ハッシュ」を書いたメモを添える（秘密情報は書かない）。
- 【私見】保管先を 2 か所（例: 手元の暗号化ディスク + 暗号化したうえで別の場所）にする。

---

## 5. 投入（D1 へのインポート）

### 5.1 確認済みの仕様

【事実】（https://developers.cloudflare.com/d1/best-practices/import-export-data/、メモ 12 章）

- `wrangler d1 execute <db> --remote --file=<file>.sql`。最大 5 GiB。
- SQLite 方言の SQL が必要。**PostgreSQL のデータは直接インポートできない**。
- `BEGIN TRANSACTION` / `COMMIT` を除く。1 文 100 KB 以下（大きな INSERT は分割）。
- FK 違反はテーブルの順序に注意するか `PRAGMA defer_foreign_keys = true`。
- エクスポートは `wrangler d1 export <db> --remote --output=x.sql`（`--no-schema` 等）。**エクスポート中は他のリクエストがブロックされる**。
- 書き込み行の上限: Free 10 万行/日、Paid 月 5,000 万行込み（メモ 2 章、01 論点4）。Free で日次の上限に達すると、その日は D1 へのクエリが失敗する（01 論点4）。
- **D1 の制限**（【事実】https://developers.cloudflare.com/d1/platform/limits/ 、確認日 2026-12-12）:
  - `BEGIN` / `COMMIT` は使えない（D1 が拒否する。上記の import-export ページでも投入ファイルから除くよう記載）。
  - 1 Worker 呼び出し（リクエスト）あたりのクエリ数は **Free 50 / Paid 1,000**（`batch()` は 1 回と数える）。【未確認】U-33: この上限が `wrangler d1 execute --file` のファイル投入にも当てはまるか（limits ページは「Worker 呼び出しあたり」と書いており、ファイル投入については書いていない）。【私見】アプリ側では、一覧と件数の取得などを `batch()` にまとめれば 50 に収まる。
  - 1 DB のサイズ上限は **Free 500 MB / Paid 10 GB**。Free のストレージ 5 GB はアカウント全体の枠で、1 DB の上限とは別。本番データ（2.2 のサイズ）が 1 DB の上限に収まることを投入前に確かめる。
- **スキーマとデータは別の手順で入れる**: スキーマ（テーブル・インデックス）は `wrangler d1 migrations apply` で、Git 管理の連番マイグレーションとして適用する（決定事項 3）。既存データの投入は**マイグレーションファイルに含めず**、変換スクリプトが作った SQL を `wrangler d1 execute --file` で流す。【私見】理由: データファイルにはメールアドレスや平文のトークンが含まれ、リポジトリに置けない（4.3）。また、マイグレーションは `d1_migrations` に記録され、一度だけ適用される前提なので、リハーサルのたびに入れ直すデータには向かない。
- 【私見】プランは決定事項 4（Free で始め、Paid の要否は運用後に判断）による。Free で投入する場合は、投入する行数（2.2 の件数の合計。同じ日にリハーサルで再投入するならその分も足す。削除が書き込み行に数えられるかは【未確認】）が 1 日 10 万行に収まるかを事前に計算し、超えるなら日を分けるか、切替前に Paid にする。切替当日に上限に当たると、新環境がその日使えなくなる。

### 5.2 手順

1. **スキーマ**: Git で管理している連番マイグレーション（決定事項 3）を、`wrangler d1 migrations apply <データベース名> --remote` で本番 D1 に適用する（データ投入ファイルにスキーマを含めない）。【事実】（https://developers.cloudflare.com/d1/reference/migrations/ 、https://developers.cloudflare.com/d1/cli-commands/ 、確認日 2026-12-12）`apply` は未適用のマイグレーションを番号順に適用して `d1_migrations` テーブルに記録し、適用前に確認を求め、適用後にバックアップを取る。途中で失敗したら、そのマイグレーションだけロールバックされ、それ以前のものは適用済みのまま残る。DB はバインディング名でなくデータベース名で指定するよう推奨されている。【私見】適用前に `wrangler d1 migrations list <データベース名> --remote` で未適用の一覧を見る。ローカル D1（`--local`）で同じマイグレーションを先に通しておく。Wrangler で `--local` / `--remote` を省いたときの既定は確認したページに書かれていない（【未確認】U-34）ので、常に明示する。
2. **データファイルの生成**（変換スクリプト）:
   - 先頭に `PRAGMA defer_foreign_keys = true;`。
   - 順序: `User` → `Account` → `Page`（親から子）。
   - 複数行 INSERT を **1 文 100 KB 未満**（【私見】余裕を見て 90 KB 程度）で区切る。1 行だけで 100 KB を超える行があればスクリプトが停止して報告する（その場合の分割方法は【未確認】U-10。【私見】一旦短い値で INSERT し、`UPDATE ... SET description = description || '...'` で継ぎ足す方法が考えられる）。
   - 【私見】テーブルごとにファイルを分ける（失敗箇所を特定しやすくする）。
3. **ローカル D1 で通す**: `wrangler d1 execute <db> --local --file=...` → 照合（第 7 章）。
4. **本番 D1 に入れる**【要確認操作】（本番の D1 への書き込み）: `--remote` で同じファイルを流す → 照合。
5. **失敗時**: `wrangler d1 execute --file` が途中で失敗したときに部分的に適用されるかは【未確認】U-09（`migrations apply` のロールバックの記述は、マイグレーションについてのもので、`execute --file` には当てはまるか書かれていない）。【私見】再実行は「子から順に全行を削除（`Page` → `Account` → `User`。Better Auth の `session` / `verification` も空にする）→ 最初から流し直す」で行う。切替前の D1 は本番トラフィックを受けていないので安全。さらに【事実】D1 の Time Travel（Free 7 日 / Paid 30 日）で過去の時点に戻せる（メモ 2 章）。

### 5.3 本番 D1 の使い方

- 【私見】本番用の D1 を `apac` で 1 つ作り、**リハーサルではこれに D-2 世代を入れて検証用ホストから使う**。切替当日に全行削除 → 最終ダンプ D-final を投入する。こうすると、切替当日に使う DB・バインディング・スキーマ適用の手順をリハーサルで確かめられる。【事実】location hint は作成時に指定し、作成後に変えられるかは記載なし（メモ 2 章）なので、作成は一度だけ慎重に行う。
- 検証用ホストでの書き込み（互換性テストで追加したページ等）は、切替当日の全行削除で消える。
- 【私見】「全行削除」はアプリのテーブル（`Page` / `Account` / `User` と Better Auth の `session` / `verification`）だけを対象にし、**`d1_migrations`（適用済みマイグレーションの記録）は消さない**。消すと、次の `wrangler d1 migrations apply` が適用済みのマイグレーションを再実行しようとする。スキーマを作り直したい場合は、新しい D1 を作るのではなく（`apac` の作成は一度だけにしたいため）、連番マイグレーションで変更を足す。

---

## 6. 切替手順（時系列）

所要時間はすべて**未計測**。手順 12（切替リハーサル）で計測し、この表に書き足す。

### 6.1 全体像

| # | フェーズ | 手順 | 種別 |
|---|---|---|---|
| 1 | 事前準備 | 決定事項（第 11 章）を確定する | ユーザー判断 |
| 2 | 事前準備 | 本番 `DATABASE_URL` の接続先を確認する（4.2-1） | 【要確認操作】読み取り |
| 3 | 事前準備 | 件数・サイズ・スキーマ差分を確認し、ダンプ D-1 を取得・保管する（2.2、4.2） | 【要確認操作】読み取り |
| 4 | 事前準備 | Cloudflare の準備: 本番 D1 の作成（`apac`）、R2 バケットと画像用カスタムドメインの作成。Workers のプランは決定事項 4 による（Free で始める。CPU 時間は計測済みで、Paid の要否は運用後に判断する） | 【要確認操作】Cloudflare への書き込み |
| 5 | 事前準備 | Google OAuth のリダイレクト URI に、検証用ホストと本番ホストの Better Auth のコールバックを追加する（パスは【未確認】U-13）。**旧 NextAuth の URI は消さない**（切り戻し用） | 【要確認操作】Google Cloud の設定変更 |
| 6 | 事前準備 | Vercel Blob の 1 件を R2 にコピーし、SHA-256 を比べる（2.1）。**このコピーは切替前に必須**（03 の P7 を後回しにする場合も行う）。Blob 側は消さない | 【要確認操作】R2 への書き込み |
| 7 | 事前準備 | 変換スクリプト・照合スクリプト・**差分取り込みの手順とスクリプト**（手順 21、6.2）・**逆変換スクリプト**（第 8 章）を作り、D-1 でローカル D1 に投入して照合する | ローカルのみ |
| 8 | 新環境の検証 | 新アプリを検証用ホスト（決定項目 N-05）にデプロイする。検証用ホストは `X-Robots-Tag: noindex` 等で検索エンジンに載せない（【私見】） | 【要確認操作】Cloudflare への書き込み |
| 9 | 新環境の検証 | ダンプ D-2 を取得し、本番 D1 に投入して照合する（第 5 章） | 【要確認操作】読み取り + D1 書き込み |
| 10 | 新環境の検証 | 互換性テスト C-01〜C-51 を参照環境（ローカルの現行アプリ）と比べる。外部クライアントは、ホストだけ検証用に替えたコピー（iOS ショートカットの複製、Alfred Workflow のコピー）で試す（可否は【未確認】U-24） | 検証 |
| 11 | 新環境の検証 | 作者のアカウントで Google ログイン（V-07、V-08）、トークン再生成を確認する。画像表示（V-09）は 03 の P7 を終えている場合に確認する（7 章の Go 条件） | 検証 |
| 12 | 新環境の検証 | **切替リハーサル**: 手順 14〜21 を検証用ホストで通し、各手順の所要時間を測る。検証用ホストを Custom Domain にして証明書発行の時間も測る。切り戻し（第 8 章）の逆変換も一度通す | 検証 |
| 13 | 切替前日まで | `atodeyomu.morishin.me` の CNAME の TTL を下げ（60 秒を想定。設定できるかは【未確認】U-15）、**少なくとも 300 秒**（現行 TTL Auto = 300 秒【事実】メモ 11 章）待つ。Go / No-Go を判断する | 【要確認操作】DNS 変更 |
| 14 | 切替当日 | **書き込み停止の開始**: 開始時刻（UTC）を記録する。以降、旧環境への書き込みは手順 21 の差分取り込みで拾う（6.2） | — |
| 15 | 切替当日 | 最終ダンプ D-final を取得し、件数・SHA-256・内容ハッシュを記録する | 【要確認操作】読み取り |
| 16 | 切替当日 | 本番 D1 の全行を削除 → D-final を変換して投入 → 照合（V-01〜V-04 が合格するまで次に進まない） | 【要確認操作】**破壊的**（D1 の全行削除）+ 書き込み |
| 17 | 切替当日 | CNAME（`cname.vercel-dns.com`）を削除し、**直後に** Workers Custom Domain に `atodeyomu.morishin.me` を追加する。Vercel 側のドメイン設定は残す | 【要確認操作】DNS 変更 |
| 18 | 切替当日 | 証明書の発行と疎通を確認する（`https://atodeyomu.morishin.me/robots.txt` が新環境の応答になる）。確認できた時点を**書き込み停止の終了**とし、時刻を記録する | 確認 |
| 19 | 切替当日 | スモークテスト: トークン API（C-01、C-04、C-08、C-11）、公開ページ（C-41〜C-48）、Google ログイン（V-07、V-08） | 確認（トークン API の成功ケースは作者のアカウントで行い、追加したテストページは後で削除する） |
| 20 | 切替当日 | 外部クライアントの確認: iOS ショートカット、Alfred、Chrome 拡張、cURL、Android の PWA 共有（再ログイン後） | 確認 |
| 21 | 切替後 | 旧環境へのアクセスが止まったこと（Vercel のログで確認。【私見】）を待って差分ダンプ D-diff を取り、D-final との差分（追加・更新・削除）を確認する。差分があれば新環境に反映する | 【要確認操作】読み取り + D1 書き込み |
| 22 | 切替後 | 切り戻し期間の監視（Workers Logs / Issues）。期間が終わったら第 9 章の片付けへ | 運用 |

**手順数: 22**（事前準備 7、新環境の検証 5、切替前日 1、切替当日 7、切替後 2）。

### 6.2 書き込み停止の考え方

- 【私見】旧環境（Vercel）を読み取り専用にする仕組みは現行コードに無いと見ている（メモ 12 章の私見。棚卸しでは確認していない）。
- 前提（【私見】の推奨）: **強制的な停止はしない**。手順 14〜18 の間に旧環境へ来た書き込み（トークン API、Web からの追加・既読化・削除・設定変更）は、手順 21 で D-final と D-diff の全列の差分を取って拾う。`Page` に `updatedAt` が無い（【事実】棚卸し 4.5）ので、`createdAt` だけでは既読化・削除を拾えない。**全テーブル・全列の比較**で行う。
- 強制停止したい場合の案（決定項目 N-03）: Vercel に書き込み系を 503 にするメンテナンス版をデプロイする。【私見】Vercel への書き込みが増え、切り戻し時に元のデプロイへ戻す手間も増えるので推奨しない。
- CNAME 削除から Custom Domain の証明書発行までは、HTTPS で到達できない時間がありうる（長さは【未確認】U-16）。この間のトークン API は失敗する。アクセスの少ない時間帯（決定事項 9）に行う。
- `atodeyomu.vercel.app` は切替後も旧環境に届く。【私見】ここへの書き込みは想定しないが、手順 21 の差分確認で拾える。

---

## 7. 検証項目と合格基準

| # | 項目 | 方法 | 合格基準 |
|---|---|---|---|
| V-01 | 件数 | 2.2 のクエリ（PostgreSQL）と同等の `SELECT count(*)`（D1） | `User`、`Page` が完全一致。`Account` は `google` の件数と一致。`Session` / `VerificationToken` は 0（移さない） |
| V-02 | 内容ハッシュ | 4.2-7 の正規化で両側の SHA-256 を計算。D1 側は `wrangler d1 export` で取り出したものを手元の SQLite に読み込んで計算する（【私見】。export 中は他のリクエストがブロックされる【事実】ので、切替当日はトラフィックを受ける前に行う） | `User`（`emailVerified` は変換後の値で比較、`image` は書き換えた 1 件を除く）と `Page` の全列で一致 |
| V-03 | 制約 | `(userId, url)` の重複 INSERT、存在しない `userId` の `Page` INSERT をローカル D1 で試す | どちらも失敗する（FK の強制は【未確認】U-06。失敗しなければ設計を見直す） |
| V-04 | トークンの保持 | `personalAccessToken` を両側で比べる（値は画面・ログに出さず、ハッシュで比べる） | 全ユーザーで一致 |
| V-05 | 代表ユーザーでの表示比較 | 作者のアカウント・非公開ユーザー 1 人・ページ数が最多のユーザー 1 人について、未読・既読の 1〜2 ページ目、`totalCount`、RSS を参照環境と比べる | `id` の並び・件数・各フィールドが一致（NULL の並びは【未確認】U-05） |
| V-06 | 大文字小文字 | ユーザー名を大文字に変えた URL・API | 404（参照環境と同じ） |
| V-07 | ログイン（再ログイン） | 作者のアカウントで Google ログイン | 既存の `User.id` に紐付く。**新しい User が作られない**（ログイン前後で `User` の件数が同じ）。`/welcome` に飛ばされない（`registerCompleted` が保たれる） |
| V-08 | ユーザー名・画像の保持 | ログイン前後で `User.name`、`User.image` を比べる | 変わらない（【未確認】U-12） |
| V-09 | 画像 | (a) コピー: R2 のオブジェクトを取得し元ファイルと比べる。(b) 表示: R2 の公開 URL を取得し、`User.image` を書き換えたユーザーのページで表示する | (a) SHA-256 が一致（**切替前に必須**）。(b) 200、ページの OG 画像・アイコンに出る（03 の P7 を終えている場合のみ。下の Go 条件） |
| V-10 | トークン API の契約 | C-01〜C-15 | 全件で期待結果どおり（参照環境と差がある場合は原因を記録し、契約に関わる差はゼロ） |
| V-11 | 一覧 API・Share Target | C-21〜C-35 | 同上 |
| V-12 | 公開ページの URL 比較 | 参照環境の sitemap の全 URL と、`/`、`/en`、`/robots.txt`、各ユーザーの `/rss`・`?read=1` について、ステータスコードと主要な metadata を比べる | ステータスが全件一致、canonical・hreflang・robots・title が一致 |
| V-13 | トークン再生成 | 作者のアカウントで再生成 → 旧トークンで 401、新トークンで 201 | 期待どおり |
| V-14 | 差分取り込み（手順 21） | D-final と D-diff の差分を新環境に反映した後、D-diff に対する差分を再計算 | 反映漏れがゼロ（新環境で切替後に書かれた行は除く） |

切替の Go 条件（手順 13・16）: V-01〜V-13 がリハーサルで合格していること、切替当日の V-01・V-02・V-04 が合格していること。ただし画像（V-09）は次のとおり条件付きにする（03 の「P7 は切替の前提にしない」と揃える）:

- V-09 (a)（R2 へのコピーと SHA-256 の一致）は**常に必須**。
- V-09 (b)（R2 からの表示）は、03 の P7 を終えている場合は必須。P7 が終わっていない場合、またはユーザーが画像の切替を延期すると決めた場合は Go 条件から除外する。【私見】その場合は `User.image` を書き換えず Vercel Blob の URL のまま移し、Vercel Blob を消さない（9.2）。

---

## 8. ロールバック

### 8.1 切り戻す条件（例）

- トークン API が契約どおりに動かない（ステータス・形式の違い、取得の失敗が多発）。
- データの欠落・不整合が見つかり、すぐに直せない。
- ログインで既存ユーザーに紐付かない（新しい User が作られる）。

### 8.2 手順

すべて【要確認操作】。

1. Workers Custom Domain から `atodeyomu.morishin.me` を外す。
2. `atodeyomu.morishin.me` に `CNAME cname.vercel-dns.com`（DNS only）を作り直す（【事実】切替前の設定。メモ 11 章）。
3. Vercel 側でドメインが有効なまま（手順 17 で外していない）であることを確認し、トークン API・公開ページの疎通を見る。
4. 新環境で書かれたデータを旧 DB に戻す（8.4）。
5. 新環境（Worker）は消さずに残し、原因を調べる。

### 8.3 猶予時間

- 【事実】Supabase Free は 7 日間の低アクティビティで一時停止する（メモ 0 章）。切替後は旧環境へのアクセスが無くなるので、【私見】**切替から 7 日程度で旧 DB は止まる見込み**。止まると、切り戻しの前に Supabase の復元が必要になる（90 日以内なら可能【事実】、所要時間は【未確認】U-23）。
- 前提（【私見】の推奨）: **すぐに切り戻せる期間は切替後 7 日**とする。それ以降の切り戻しは「Supabase を復元 → 8.4 で全データを戻す」になり、時間がかかる。
- Vercel 側には一時停止の記載は見つかっていない。Vercel の残置期間は決定事項 10。

### 8.4 切替後に新環境で書かれたデータの扱い

**推奨（決定項目 N-04）: 戻す。** 読み終わり状態や追加したページを失うのは、このサービスでは影響が大きいため（【私見】）。

- 方法（【私見】）: 切り戻し時点で新環境の D1 を `wrangler d1 export` で取り出し、D-final（切替時点の状態）との全列の差分を取り、旧 DB 向けの SQL（INSERT / UPDATE / DELETE）を逆変換スクリプトで作る。`Page` に `updatedAt` が無いので、差分は必ず全列比較で取る。
  - `User`: 新規ユーザー（`id` を保つ）、`name`・`private`・`image`・`personalAccessToken`（再生成された場合）・`updatedAt` の変更を戻す。`emailVerified` は boolean から戻せないので、D-final の値を使い、新規ユーザーは NULL にする（【私見】）。
  - `Account`: 新規ユーザーの Google アカウントを NextAuth の形式（`provider` / `providerAccountId`、PK は 2 列）に戻す。
  - `Page`: 追加・既読化・削除を戻す。`id` は保つ。
  - `Session`: 戻さない（旧環境には旧 Cookie のセッションが残っている。新規ユーザーは旧環境で再ログインが要る）。
  - R2 に新しくアップロードされた画像: R2 の公開配信を止めずに残せば、`User.image` の URL はそのまま使える（【私見】）。
- 旧 DB への書き込みは【要確認操作】（本番への書き込み）。逆変換は手順 12 のリハーサルで一度通しておく。
- 戻すのを諦める場合（決定項目 N-04 で「戻さない」を選んだ場合）、切替後に書かれたデータは失われる。その場合も D1 のエクスポートは保管する。

---

## 9. 切替後の運用

### 9.1 Supabase の一時停止対策

- 【私見】の推奨: **一時停止を受け入れる**。ダンプ D-final・D-diff を控えとして持ち、復元が必要なら 90 日以内に Supabase を復元する。
- 代案: 定期的に軽いクエリを送って停止を防ぐ。何が「アクティビティ」として数えられるかは【未確認】U-23。接続情報を Cloudflare 側に置くことになり、秘密情報の置き場が増えるので推奨しない。
- 切り戻し期間の終了後、Supabase（Marketplace 統合）を消すかどうかは決定事項 10。消す前に、D-final・D-diff が読めること（`pg_restore --list` 等で中身を確認）を確かめる。

### 9.2 Vercel の停止時期

前提（決定事項 10）: 切り戻し期間（推奨 7 日、8.3）の終了後に次の順で片付ける。いずれも【要確認操作】。

1. Vercel プロジェクトから `atodeyomu.morishin.me` を外す。
2. Google OAuth のリダイレクト URI から旧 NextAuth のものを外す。
3. Vercel Blob の 1 件を、R2 側の表示（V-09 (b)）を確かめ、`User.image` が Blob の URL を参照していないことを確かめたうえで消す（画像の切替を延期した場合は、P7 を終えて V-09 (b) が合格するまで消さない）。
4. Vercel の環境変数（`SENTRY_*` を含む。決定事項 11）とプロジェクトを消すか、残すかを決める。
5. Vercel の Supabase 統合が注入している環境変数（`SUPABASE_SERVICE_ROLE_KEY`、`SUPABASE_JWT_SECRET`、`SUPABASE_ANON_KEY`、`POSTGRES_URL` 系など。【事実】メモ 0 章）と、手動で設定された `DATABASE_URL` / `DIRECT_URL` を掃除する。【私見】秘密情報を含むので、Supabase を残す場合でも Vercel 側からは外す。統合の変数は統合（storage store）の接続を外すと消える可能性があるが【未確認】なので、外した後に一覧で残っていないことを確かめる。値はどこにも書き写さない。
6. DNS の TTL を Auto に戻す（Custom Domain の場合の TTL の扱いは実行時に確認）。

### 9.3 バックアップ方針（D1）

- 【事実】D1 の Time Travel は Free 7 日 / Paid 30 日（Paid は 10 分あたり 10 回までの restore）（メモ 2 章）。決定事項 4 により Free で始めるので、まずは 7 日。
- 【私見】Time Travel は同じ D1 の中の仕組みなので、アカウントの事故に備えて**定期的に `wrangler d1 export` で外に取り出す**。【事実】export 中は他のリクエストがブロックされる（メモ 12 章）ので、アクセスの少ない時間に行う。頻度と保存先は決定項目 N-08（【私見】週 1 回、ダンプと同じ扱いの場所）。
- 取り出したファイルにもメールアドレスと平文のトークンが含まれるので、4.3 と同じ扱いにする。

---

## 10. 既存の不具合の扱い

前提（01 の決定事項 12 の推奨）: **移行では現行と同じ挙動で移し、直すのは移行後に別の変更として行う**。以下は移行後の候補。「確認済み」はソースのコードで確認したもの（棚卸し）、「要検証」は実機や本番データで確かめていないもの。

| # | 内容 | 状態 | 出典 |
|---|---|---|---|
| B-01 | `requestAddToMyUnread` に認可チェックが無く、非公開ユーザーのページも `pageId` が分かれば自分の未読にコピーできる | 確認済み（コード） | 棚卸し 2.3 |
| B-02 | 初回ログイン時にメールのローカル部から作った名前に `.` や `+` が入ると、自分の `/[userName]` が 404 になる | 確認済み（コード）。該当ユーザー数は要検証（2.2 のクエリ） | 棚卸し 10 章 |
| B-03 | 禁止名が `welcome` だけで、`en`・`api` などと衝突しうる。空文字のユーザー名が通るか | 要検証 | 棚卸し 2.1・3.7 |
| B-04 | ユーザー名更新で、どの DB エラーも「This name is already taken.」になる | 確認済み（コード） | 棚卸し 3.7 |
| B-05 | 一覧 API で `perPage` 未指定が 1 件になる。`perPage=abc` の挙動 | 前者は確認済み（コード）、後者は要検証 | 棚卸し 10 章 |
| B-06 | トークン API の緩さ（`Bearer ` 無しでも通る、定数時間比較でない、404/401 でユーザーの存在が分かる） | 確認済み（コード）。前提として**残す**（決定事項 6） | 棚卸し 5.1・5.2 |
| B-07 | トークン API で不正な JSON・`url` 欠落時の応答 | 要検証（500 と推測） | 棚卸し 5.1 |
| B-08 | `PageInfo` にタイムアウト・サイズ上限・SSRF 対策・プロトコル検証が無い | 確認済み（コード）。足すかは決定事項 7 | 棚卸し 7.1 |
| B-09 | `PageInfo` が HTTP ステータスを見ず、エラーページの title を保存する | 確認済み（コード） | 棚卸し 7.1 |
| B-10 | `PageInfo` の Cookie 引き継ぎで、`Set-Cookie` の属性まで Cookie ヘッダーに載せ、置き換え（累積しない） | 確認済み（コード） | 棚卸し 7.2 |
| B-11 | `<title>` が空要素のとき og:title に fallback しない、`meta` 属性の大文字小文字を区別、`rel="shortcut icon"` を拾わない、文字コードを UTF-8 前提で扱う | 確認済み（コード） | 棚卸し 7.1・7.3 |
| B-12 | `requestReadPage` / `requestDeletePage` が存在しない `pageId` で例外になる | 確認済み（コード） | 棚卸し 2.3 |
| B-13 | プロフィール画像の形式・サイズの検証が無く、古い画像を消さない | 確認済み（コード） | 棚卸し 3.6 |
| B-14 | `sitemap.xml` の `lastModified` がページの追加を反映しない | 確認済み（コードからの推論） | 棚卸し 6.7 |
| B-15 | RSS の `guid` を設定していない（実際の出力） | 要検証 | 棚卸し 6.8 |
| B-16 | `personalAccessToken` を平文で保存し、クライアントのセッションにも載せている | 確認済み（コード） | 棚卸し 10 章 |
| B-17 | 一覧クエリ用のインデックスが無い | 確認済み（`db/schema.sql`）。本番に独自インデックスがあるかは要検証。【私見】インデックスの追加は挙動を変えないので、初期スキーマに入れてもよい（決定項目 N-07） | 棚卸し 4.5 |
| B-18 | 入力 URL のフラグメント（`#...`）が保存 URL に残るか | 要検証 | 棚卸し 7.4 |
| B-19 | 未使用と思われる `POST /api/users/[userName]/picture` | 呼び出し元が見つからない（要検証） | 棚卸し 2.2 |

---

## 11. 未確認事項と、実行前にユーザーが決める項目

### 11.1 実行前にユーザーが決める項目

01 の決定事項（番号は 01 のもの）:

| 01 の # | 項目 | この計画での前提 | この計画への影響 |
|---|---|---|---|
| 1 | フレームワーク（Hono + JSX + htmx か vinext か）。htmx は 4.x で決定済み | Hono + htmx 4.x（4.0.2 固定） | 互換性テストの対象実装 |
| 2 | 本番 DB を D1 にするか | D1 | 第 3〜5 章の全体 |
| 3 | スキーマ管理の方式（psqldef は廃止） | **決定済み**: `wrangler d1 migrations`（連番 SQL、Cloudflare 標準）。連番 SQL は Drizzle のスキーマから `drizzle-kit generate` で生成し Git で管理。クエリは Drizzle | 第 3・5 章のスキーマ適用（5.1、5.2-1）、U-34 |
| 4 | Workers は Free で始め、計測結果に基づき Paid の要否を運用後に判断する | **決定済み**: Free で始める。`PageInfo` は HTMLRewriter | 手順 4、5.1 の D1 の日次上限（Free）、Time Travel（Free 7 日）、C-14a・C-14b、U-35 |
| 5 | 全ユーザーの再ログインを許容するか | 許容する | 2.6、Session を移さない |
| 6 | トークン API の緩い挙動を残すか | 残す | C-06・C-07・C-08 の期待結果 |
| 7 | `PageInfo` にタイムアウト等を足すか | 移行では足さない | C-13・C-14 の期待結果 |
| 8 | 画像の公開ホスト名、アップロード機能を残すか | R2 + カスタムドメイン、機能は残す | 手順 4・6、V-09 |
| 9 | 書き込み停止の許容と切替の日時帯 | 許容する。日時帯は未定 | 手順 13〜18 |
| 10 | Vercel と Supabase を残す期間 | 切替後 7 日（8.3） | 8.3、9.2 |
| 11 | Sentry を使い続けるか、`SENTRY_*` の扱い | 未定 | 9.2-4 |
| 12 | 既存の不具合を引き継ぐか直すか | 引き継ぎ、移行後に直す | 第 10 章 |
| 13 | 本番 DB の接続先・行数・サイズの確認 | 手順 2・3 で確認する | 全体の前提 |
| 14 | CSS の方式 | **決定済み**: 通常の CSS（CSS 変数、Static Assets、`prefers-color-scheme`）。Panda CSS / Park UI は使わない | なし（データ移行・切替の手順には関わらない）。CSS ファイルは Static Assets の 1 つとして新環境に含まれる。見た目の再現範囲は 03 の P3 で決める |

この計画で追加した決定項目:

| # | 項目 | 推奨（【私見】） |
|---|---|---|
| N-01 | D1 の日時の保存形式（INTEGER epoch ミリ秒 / TEXT ISO 8601） | INTEGER epoch ミリ秒 |
| N-02 | ダンプの保管場所と保持期間（ダンプには個人情報と平文トークンが含まれる） | リポジトリ外の暗号化ディスク + もう 1 か所。D-final・D-diff は長期保持 |
| N-03 | 切替時に旧環境の書き込みを強制的に止めるか（Vercel にメンテナンス版をデプロイ） | 止めない。差分取り込み（手順 21）で拾う |
| N-04 | 切り戻し時に、新環境で書かれたデータを旧 DB に戻すか | 戻す（逆変換スクリプトを事前に用意しリハーサルする） |
| N-05 | 検証用ホスト名（`*.workers.dev` か `next.atodeyomu.morishin.me` 等）と、検索エンジン対策・アクセス制限 | 別サブドメイン + `noindex` |
| N-06 | `Account` の OAuth トークン列（`access_token` 等）を移すか | 移さない（NULL）。再ログインで発行される前提。U-14 の確認後に確定 |
| N-07 | 一覧用インデックスを初期スキーマに入れるか | 入れてもよい（挙動は変わらない） |
| N-08 | D1 の定期エクスポートの頻度と保存先 | 週 1 回、N-02 と同じ扱いの場所 |
| N-09 | 再ログインが必要になることをユーザーに告知するか、その方法 | 告知手段が無ければ告知しない。作者のアカウントで先に確認する |

**決める項目の数: 23**（01 由来 14 + この計画で追加 9。01 の 3・4・14 は決定済み）。

### 11.2 未確認事項

| # | 内容 | 確かめる時期・方法 |
|---|---|---|
| U-01 | `DATABASE_URL` / `DIRECT_URL` の接続先が Marketplace の Supabase と同じか | 手順 2（ユーザーが Vercel のダッシュボードで確認） |
| U-02 | 本番のテーブル構成・行数・サイズ、`db/schema.sql` に無い独自インデックスや列、アプリのテーブルがある schema 名 | 手順 3 |
| U-03 | `pg_dump` が Direct 接続で繋がるか（IPv6 の問題）、Session 接続で代替できるか | 手順 3 |
| U-04 | 本番 PostgreSQL のバージョンと `pg_dump` クライアントの互換 | 手順 3（`SELECT version();`） |
| U-05 | SQLite / D1 の `DESC` での NULL の並び、`NULLS FIRST` の対応 | 手順 7（ローカル D1）、V-05 |
| U-06 | D1 で FK が既定で強制されるか、`ON UPDATE CASCADE` の扱い | 手順 7、V-03 |
| U-07 | D1 の TEXT の比較と UNIQUE が大文字小文字を区別すること | 手順 7、V-06 |
| U-08 | SQLite の `CURRENT_TIMESTAMP` の形式（ミリ秒を含まない見込み） | 手順 7（既定値は使わない方針） |
| U-09 | `wrangler d1 execute --file` が途中で失敗したときに部分適用されるか | 手順 7（わざと失敗するファイルで試す） |
| U-10 | 1 行で 100 KB を超える INSERT になる行があるか、その場合の分割方法 | 手順 3（最大長の確認）、手順 7 |
| U-11 | Better Auth が移した account で既存の user に紐付けるか、メール一致時の挙動 | 手順 11、V-07 |
| U-12 | Better Auth がサインイン時に `name` / `image` を Google のプロフィールで上書きするか | 手順 11、V-08 |
| U-13 | Better Auth の OAuth コールバックのパス | 実装時（手順 5 の前） |
| U-14 | 再ログイン時に Better Auth が account の OAuth トークン列を更新するか | 手順 11 |
| U-15 | DNS only のレコードで TTL を 60 秒に設定できるか | 手順 13 |
| U-16 | CNAME 削除から Custom Domain 追加・証明書発行までの不通時間 | 手順 12（検証用ホストで計測） |
| U-17 | Workers Custom Domain の追加方法の詳細（ダッシュボード / wrangler の設定） | 手順 8・12 |
| U-18 | 現行のトークン API の 404 応答のボディと `Content-Type` | 手順 10（参照環境） |
| U-19 | 現行のトークン API で不正な JSON・`url` 欠落時の応答 | 手順 10（参照環境） |
| U-20 | 現行の `POST /api/pages` 成功時の redirect ステータス（307 と推測） | 手順 10（参照環境） |
| U-21 | 現行の RSS の `guid` の出力 | 手順 10（参照環境） |
| U-22 | Vercel Blob の 1 件がどのユーザーの画像か、`User.image` に入っている URL の形 | 手順 3・6 |
| U-23 | Supabase Free の一時停止で何がアクティビティとして数えられるか、復元の所要時間 | 必要になった時（Supabase Docs で確認） |
| U-24 | iOS ショートカット・Chrome 拡張が読むフィールド、ホストを検証用に替えて試せるか | 手順 10 |
| U-25 | Workers での `Headers.getSetCookie()` の対応（`PageInfo` の Cookie 引き継ぎの再現に必要） | 実装時（C-03 で確認） |
| U-26 | Cloudflare が `Accept-Language` を書き換えないこと | 手順 10（C-50） |
| U-27 | D1 の `apac` の実際の配置先と日本からのレイテンシ | 手順 4 の後に計測 |
| U-28 | 現在の Cloudflare アカウントの Workers プラン（Free / Paid） | 手順 4 |
| U-29 | `wrangler d1 export` の出力を照合に使えるか（手元の SQLite に読み込めるか） | 手順 7 |
| U-30 | （解消）D1 の 1 DB あたりのサイズ上限は Free 500 MB / Paid 10 GB（【事実】https://developers.cloudflare.com/d1/platform/limits/ 、確認日 2026-12-12）。Free のストレージ 5 GB はアカウント全体の枠 | 手順 3 で本番のサイズと比べる |
| U-31 | （解消・不要）hazel を D1 に適用する経路。決定事項 3 で `wrangler d1 migrations` に決まり、hazel は使わない | — |
| U-32 | （解消）外部ページ解析の CPU 時間は計測済み【事実（計測）】: HTMLRewriter で中央値 2.5 ms・最大 32 ms、10 ms 超え 44 件中 4 件、制限超過 0 件（01 論点4） | — |
| U-33 | 1 Worker 呼び出しあたりのクエリ数の上限（Free 50 / Paid 1,000）が `wrangler d1 execute --file` のファイル投入にも当てはまるか | 手順 7（ローカル）・手順 9（本番 D1 へのリハーサル投入）で、件数の多いファイルを流して確かめる |
| U-34 | Wrangler の `d1 migrations apply` / `list` で `--local` / `--remote` を省いたときの既定（確認したページに記載なし） | 手順では常に明示するので実害は無い。気になれば手順 7 で確かめる |
| U-35 | Workers Free の CPU 制限の猶予（計測では約 1.9 秒で `exceededCpu`。公式は 10 ms）が将来変わるか。Paid にする判断基準 | 運用後（Workers のログで `exceededCpu` を監視する）。設計は 10 ms を前提にする |

**未確認として残した項目の数: 32**（U-01〜U-35 のうち、解消した U-30・U-31・U-32 を除く）。

---

## 実施結果（2026-12-13）

上の計画は書き換えず、実際の結果をここに記す。

- 実施日: 2026-12-13。
- データ移行: 旧 Supabase（Postgres、プロジェクト `atodeyomu`）から本番 D1（`atodeyomu-rebuild`）へ。件数は user 38、account 38、page 401。Session と VerificationToken は移していない（既存ユーザーは Google で再ログイン）。
- DNS 切替: ゾーン `morishin.me` は Cloudflare。旧 Vercel の CNAME を削除し、Worker `atodeyomu-rebuild`（`--env production`）の Custom Domain として `atodeyomu.morishin.me` を設定した（`wrangler.jsonc` の `routes` に `custom_domain: true`）。Cloudflare が DNS レコードと証明書を作る。旧アプリは本番では動いていない。
- OAuth: 本番用の Google クライアントを新規に用意し、シークレットで設定。redirect URI は `https://atodeyomu.morishin.me/api/auth/callback/google`。開発用クライアントとは別。
- 本番の最新の deploy は Version `a0497dfd-1a3e-45c0-9c13-007459ca332c`（その後はテストだけを変更）。
- 残り: 旧 Vercel プロジェクトの削除（ユーザーの判断）。移行用の作業ファイル（scratchpad の `migration` と `d1dry`）の削除（ユーザーが手元で行う）。トークン API と pageinfo のテストの再実行は未実施。
