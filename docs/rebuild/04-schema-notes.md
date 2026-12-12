# 04. スキーマの対応表（旧 Prisma → D1 / Drizzle）

- 作成日: 2026-12-12
- 正は `src/db/schema.ts`。SQL は `migrations/0000_init.sql`（`drizzle-kit generate` で生成）。
- 認証テーブルは Better Auth 1.7.30 のコアスキーマ（`@better-auth/core` の `get-tables.ts`）と、同じ版の Drizzle 生成器が SQLite 用に出す列の型（`auth` パッケージの `api.mjs`）に合わせた。Better Auth は P2 で導入済み（下の「P2 で Better Auth に渡した設定」）。
- 版: drizzle-orm 0.45.4 / drizzle-kit 0.31.11 / wrangler 4.173.1。

## 共通の方針

| 項目 | 旧（PostgreSQL / Prisma） | 新（D1 / Drizzle） | 理由 |
|---|---|---|---|
| テーブル名 | `User` `Page` `Account` `Session` `VerificationToken` | `user` `page` `account` `session` `verification` | Better Auth の既定名に合わせ、`page` も小文字にそろえた |
| 列名 | camelCase（Account の一部は snake_case） | camelCase | Better Auth の既定と同じ。旧と同じ名前の列はそのまま |
| 日時 | `TIMESTAMP(3)`（UTC） | `INTEGER`（epoch ミリ秒、Drizzle `timestamp_ms`） | Better Auth の Drizzle 生成器が SQLite で使う型。ミリ秒の精度を保てる。トークン API の `createdAt` は `Date#toISOString()` で旧と同じ `YYYY-MM-DDTHH:mm:ss.sssZ` を返せる |
| 日時の既定値 | `CURRENT_TIMESTAMP` | `(cast(unixepoch('subsecond') * 1000 as integer))` | Better Auth の生成器と同じ式 |
| 真偽値 | `BOOLEAN` | `INTEGER` 0/1（Drizzle `boolean` モード） | SQLite に BOOLEAN 型がないため |
| `id` | `TEXT`（cuid、Prisma 側で生成） | `TEXT`（アプリ側で生成） | 旧データの `id` をそのまま移せる |

## user（旧 `User`）

| 旧の列 | 新の列 | 差 |
|---|---|---|
| id | id | 同じ |
| name（UNIQUE） | name（UNIQUE） | Better Auth の `name` は UNIQUE なしが既定。URL に使うユーザー名なので UNIQUE を残した |
| email（UNIQUE） | email（UNIQUE） | 同じ |
| emailVerified（TIMESTAMP, NULL 可） | emailVerified（INTEGER 0/1, NOT NULL, 既定 0） | **型が違う**。Better Auth は真偽値。移行時は「NULL でなければ 1」に変換する想定 |
| image | image | 同じ |
| private（既定 false） | private（既定 0） | 型のみ。Better Auth では `additionalFields`（`input: false`）で扱う予定 |
| personalAccessToken（NOT NULL, 平文, UNIQUE なし） | personalAccessToken（同じ） | 同じ。値をそのまま移す。`additionalFields`（`input: false`、`returned` は P2 で決める） |
| registerCompleted（既定 false） | registerCompleted（既定 0） | 型のみ。`additionalFields`（`input: false`） |
| createdAt | createdAt | 型のみ |
| updatedAt（Prisma の `@updatedAt`、SQL 既定なし） | updatedAt（SQL 既定あり、Drizzle の `$onUpdate`） | Better Auth の user に合わせて既定値を付けた |

## page（旧 `Page`）

| 旧の列 | 新の列 | 差 |
|---|---|---|
| id / userId / url / title / description / image | 同名 | 同じ（`description` は NOT NULL のまま） |
| readAt | readAt | 型のみ（NULL = 未読） |
| createdAt | createdAt | 型のみ |
| UNIQUE `Page_userId_url_key` | UNIQUE `page_userId_url_key` | 名前のみ。upsert の衝突対象 |
| FK userId → User.id（CASCADE / CASCADE） | 同じ | 同じ |
| （なし） | INDEX `page_userId_readAt_createdAt_idx` | **追加**。一覧クエリ用。挙動は変わらない |

## account（旧 `Account`）

| 旧の列 | 新の列 | 差 |
|---|---|---|
| （なし。PK は `(provider, providerAccountId)`） | id（PK） | **新設**。移行時に生成する |
| provider | providerId | 名前（値は `google` のまま） |
| providerAccountId | accountId | 名前（Google の `sub`） |
| userId | userId | 同じ。INDEX `account_userId_idx` を追加（Better Auth の既定） |
| access_token | accessToken | 名前 |
| refresh_token | refreshToken | 名前 |
| id_token | idToken | 名前 |
| expires_at（INTEGER, 秒） | accessTokenExpiresAt（ミリ秒） | **単位と名前**。移すなら ×1000 |
| token_type | （なし） | Better Auth にない。移さない |
| session_state | （なし） | Better Auth にない。移さない |
| scope | scope | 同じ |
| （なし） | refreshTokenExpiresAt / password | Better Auth の列。今回は使わない（NULL） |
| createdAt / updatedAt | createdAt / updatedAt | 型のみ。`updatedAt` は SQL 既定なし（Better Auth と同じ） |
| PK `(provider, providerAccountId)` | UNIQUE `account_providerId_accountId_key` | Better Auth の既定にはない。旧の一意性を保つため追加した |

## session（旧 `Session`）

移行しない（全員再ログインの前提。01 決定5）。対応は参考。

| 旧の列 | 新の列 |
|---|---|
| （なし。PK なし） | id（PK） |
| sessionToken（UNIQUE） | token（UNIQUE） |
| expires | expiresAt |
| userId | userId（INDEX `session_userId_idx`） |
| createdAt / updatedAt | createdAt / updatedAt |
| （なし） | ipAddress / userAgent |

## verification（旧 `VerificationToken`）

移行しない。

| 旧の列 | 新の列 |
|---|---|
| （なし。PK は `(identifier, token)`） | id（PK） |
| identifier | identifier（INDEX） |
| token | value |
| expires | expiresAt |
| （なし） | createdAt / updatedAt |

## 確認できたこと（ローカル D1、2026-12-12）

- drizzle-kit 0.31.11 は `migrations/0000_init.sql`（トップレベル）と `migrations/meta/` を出す。サブディレクトリ形式ではないので、wrangler 設定は `migrations_dir: "migrations"` だけでよく、`migrations_pattern` は不要。`wrangler d1 migrations list --local` に `0000_init.sql` が載り、`apply --local` で適用できた（01 付録 30 は解消）。`generate` に D1 の認証情報は不要。
- SQLite の `ORDER BY x DESC` では NULL が最後に来る（ローカル D1 で確認）。PostgreSQL の `DESC` は既定で NULL が先頭。一覧は `readAt IS NULL` / `IS NOT NULL` で絞り込むので結果は変わらないが、`readAt` で絞らずに並べる箇所を作るときは `NULLS FIRST/LAST` を明示する（01 付録 23）。

## P2 で Better Auth に渡した設定（実装済み: `src/auth.ts`）

- `user.additionalFields`: `private`（boolean）、`personalAccessToken`（string、`returned: false`。セッションの JSON に載せない）、`registerCompleted`（boolean）。いずれも `input: false`、`required: false`（値は `databaseHooks.user.create.before` と `defaultValue` で入れる）。
- テーブル名・列名は既定のままなので `modelName` / `fields` の指定は不要。
- Better Auth の CLI でスキーマを生成した場合も、`src/db/schema.ts` と差がないかを確かめる（`name` の UNIQUE と `account` の UNIQUE は手で足したもの）。
