# 00. 既存アプリ機能棚卸し（ato de yomu）

調査対象: `/Users/morishin/develop/atodeyomu.morishin.me`（main ブランチ、調査時点で clean）。
ソースコードを読んだ結果のみを記載する。読み取れなかった点は「不明」と明記する。個人情報・環境変数の値・秘密情報は記載しない。

---

## 1. 概要

| 項目 | 内容 |
|---|---|
| 種別 | あとで読む（read-later）サービス。ページを保存し、未読/既読を管理し、リストを公開（RSS 付き）または非公開にできる |
| フレームワーク | Next.js 15.5.15（App Router）、React 19.0.0、`experimental.reactCompiler: true` |
| 言語 | TypeScript |
| ランタイム | Node 22.12.0（`package.json` の `volta` 指定） |
| 認証 | next-auth 4.24.14（database セッション）+ `@next-auth/prisma-adapter`。プロバイダは Google のみ |
| DB | PostgreSQL（Prisma 6 クライアント）。ローカルは `compose.yml` で postgres:15 |
| スタイリング | Panda CSS + Park UI preset（`styled-system/` は `npm run prepare` で生成） |
| クライアントデータ取得 | SWR（`useSWRInfinite`） |
| HTML 解析 | happy-dom ^15 |
| RSS 生成 | `rss` パッケージ |
| 画像保存 | `@vercel/blob` |
| ホスティング | Vercel（`vercel.json` で region `hnd1`） |
| 外部サービス | Google OAuth、PostgreSQL（`DATABASE_URL`。接続先ホストがどのサービスかは不明。後述）、Vercel Blob、Vercel Analytics、Vercel Speed Insights |

注: 依頼文は Supabase を挙げているが、リポジトリ内に Supabase への言及は見つからなかった（第 8 章参照）。

## 2. ルート一覧

`src/middleware.ts` は全リクエスト（一部静的ファイルを除く）に対し、リクエストヘッダー `x-pathname` に pathname を設定するだけ。認証・リダイレクトはしない。`/en` 判定の locale に使われる。

matcher の除外対象: `_next/static`, `_next/image`, `_next/data`, `favicon.ico`, `icon-192.png`, `og-image.png`, `og-image-ja.png`, `example_page.png`, `manifest.json`, `manifest-ja.json`, `sitemap.xml`, `robots.txt`。

### 2.1 ページ

| パス | ファイル | 認証 | 動作 |
|---|---|---|---|
| `/` | `src/app/page.tsx` | 不要 | ログイン済み（`session.user.name` あり）なら、`registerCompleted === false` は `/welcome`、そうでなければ `/{name}` へ redirect。未ログインは `LandingContent`（locale は `locale()` で判定） |
| `/en` | `src/app/en/page.tsx` | 不要 | `/` と同様の redirect。未ログインは英語固定の `LandingContent`。独自 metadata あり |
| `/welcome` | `src/app/welcome/page.tsx` | 必須（未ログインは `notFound()`） | ユーザー名設定画面。`pages` が 1 件以上、または `registerCompleted` が true なら `/{name}` へ redirect。`robots: noindex,nofollow` |
| `/[userName]` | `src/app/[userName]/page.tsx` | 公開ユーザーは不要。非公開ユーザーは本人のみ | 未読/既読リスト（`?read=1` で既読タブ）。詳細は 2.3 |
| `/[userName]/rss` | `src/app/[userName]/rss/route.ts` | 不要（非公開ユーザーは 404） | RSS。route handler |
| `/api/auth/signin`, `/api/auth/signout` 等 | next-auth 標準 | — | ログイン/ログアウトは next-auth 標準ページへのリンク（`LandingContent.tsx`, `Header.tsx`）。カスタム sign-in ページ設定は見当たらない |
| `/robots.txt` | `src/app/robots.ts` | 不要 | 第 6 章 |
| `/sitemap.xml` | `src/app/sitemap.ts` | 不要 | 第 6 章 |

`/[userName]` の挙動詳細:
- `userName` が `[^a-zA-Z0-9_-]` を含む場合は `notFound()`。ユーザー不在も `notFound()`。
- `auth()` でセッション取得後、`redirectToWelcomePageIfNeeded`（`registerCompleted === false` なら `/welcome`）。ユーザー不在判定が先なので、存在しないユーザーは先に 404。
- `user.private` かつ本人でなければ `notFound()`（404）。
- 未読・既読の 1 ページ目（20 件）をサーバーで取得し `Content`（クライアント）へ `initialPageData` として渡す。
- 静的ルート `welcome`, `en` はフォルダがあるため `/[userName]` より優先される。DB 側では `welcome` を禁止名にしているが（3.7 参照）、`en` は禁止名に入っていない（`forbiddenNames` は `["welcome"]` のみ）。この衝突への対処は不明。

### 2.2 API（route handler）

| パス | メソッド | 認証 | 動作 |
|---|---|---|---|
| `/api/auth/[...nextauth]` | GET, POST | next-auth | next-auth ハンドラ（`authConfig`） |
| `/api/pages` | POST | Cookie セッション（`auth()`） | Web Share Target 用。form の `url` / `text` / `title` のいずれかを URL として保存し、`/{name}?newPageAdded=1` へ redirect。詳細は第 3 章 |
| `/api/users/[userName]/pages` | GET | 公開ユーザーは不要。非公開は本人のセッション | ページ一覧 JSON（未読/既読、ページング） |
| `/api/users/[userName]/pages` | POST | `Authorization: Bearer <personalAccessToken>` | トークン API。ページ追加（第 5 章） |
| `/api/users/[userName]/picture` | POST | Cookie セッション、かつ本人 | プロフィール画像を Vercel Blob に保存し `User.image` を更新 |

`/api/users/[userName]/picture` の詳細:
- `request.body === null` → 400（JSON `null`）。
- セッションの `user` 無し → 401。
- 対象ユーザー不在 → 404。セッション user.id と不一致 → 403。
- クエリ `filename` の拡張子を取り、ファイル名 `{userName}-{epochMs}.{ext}` で `put(..., { access: "public" })`。
- 成功時は blob 情報（`put` の戻り値）を JSON で 200 返却し、`User.image` に `blob.url` を保存。
- この route を呼ぶクライアントコードはリポジトリ内で確認できなかった（実際の画像更新は Server Action `ProfilePictureFormAction.ts` が使われている）。利用箇所は不明。

### 2.3 Server Actions（`"use server"`）

すべて `auth()` でセッション確認。未認証は `{ state: "error", timestamp }` を返す（例外は投げない）。

| ファイル | 関数 | 動作 |
|---|---|---|
| `src/app/[userName]/AddPageFormAction.ts` | `requestAddPage` | `url` フォーム値を `PageInfo.fetch` し upsert |
| `.../AddToMyUnreadFormAction.ts` | `requestAddToMyUnread` | 他人のページ（`pageId`）を自分の未読に追加（upsert） |
| `.../ReadPageFormAction.ts` | `requestReadPage` | `pageId` と `read`（"1"/"0"）で `readAt` を現在時刻/null に更新。自分のページ以外は error |
| `.../DeletePageFormAction.ts` | `requestDeletePage` | 自分のページ（`pageId`）を削除 |
| `.../MarkAllAsReadFormAction.ts` | `requestMarkAllAsRead` | 自分の未読すべてに `readAt = now` を設定 |
| `.../ChangeVisibilityFormAction.ts` | `requestChangeVisibility` | `private` フォーム値（`Boolean(Number(...))`）で `User.private` を更新 |
| `.../AccessTokenRotateFormAction.ts` | `requestAccessTokenRotate` | `randomBytes(20).toString("hex")` で `personalAccessToken` を再生成して保存し、新トークンを返す |
| `.../ProfilePictureFormAction.ts` | `requestProfilePicture` | `image` ファイルを Vercel Blob に保存し `User.image` 更新、`revalidatePath("/")` |
| `src/app/welcome/UpdateUserNameFormAction.ts` | `requestUpdateUserName` | `name` を検証・更新し `registerCompleted = true` にする |
| `src/app/welcome/DeleteUserFormAction.ts` | `requestDeleteUser` | ログインユーザーを削除（Cascade で関連データも削除） |

補足（挙動の差異）:
- `requestReadPage` / `requestDeletePage` は `findUniqueOrThrow` を使うため、存在しない `pageId` では例外（error 状態は返らない）。
- `requestAddToMyUnread` は存在しない `pageId` なら error を返す。他人の `pageId` を認可チェックなしで参照できる（非公開ユーザーのページでも `pageId` を知っていれば自分の未読にコピー可能）。これは現状のコードの挙動として記載する。
- `requestProfilePicture` は `session.user` の有無のみ確認し、`image` フォームが File かどうかの検証はない。

## 3. 機能一覧

### 3.1 未読/既読リスト
- `/[userName]` に Unread / Read の 2 タブ。タブは URL の `?read=1` で切り替え（Link による遷移）。各タブに `totalCount` のバッジを表示。
- 1 ページ 20 件（`apiUserPageDefaultPerPage = 20`）。`useSWRInfinite` で「もっと見る」。最終ページの件数がちょうど 20 件のとき load more を表示。SWR は `revalidateOnFocus: false`, `revalidateIfStale: false`, `revalidateFirstPage: false`。
- 各アイテム（`PageListItem.tsx`）: サムネイル、タイトル、説明、ホスト名、favicon（`{origin}/favicon.ico`）。サムネイルの fallback は「ページ image → `{origin}/favicon.ico` → プレースホルダ」。
- 本人のみ: 既読/未読切替、削除、「すべて既読にする」（confirm あり）。
- ログイン済みの他人ページ閲覧時: 「自分の未読に追加」（`requestAddToMyUnread`）。ボタンの表示条件の詳細は `PageListItem.tsx` の該当部分を精査していないため不明。
- `?newPageAdded=1` が付いている場合、「Added to your unread」のトーストを表示（`/api/pages` の redirect 先）。
- ブラウザの `document.startViewTransition` があれば refresh 時に利用。
- 空メッセージ: 既読も 0 件なら "No pages have been added yet."、そうでなければ "All done!"。

### 3.2 URL 追加の経路（すべて `(userId, url)` で upsert）

| 経路 | 認証 | 入力 | 失敗時 |
|---|---|---|---|
| Web フォーム（`AddPageForm.tsx`）→ Server Action `requestAddPage` | Cookie セッション | `url` | `{ state: "error" }`。UI は「Failed to add the page」トースト（error 時に表示するコードを確認） |
| `POST /api/pages`（PWA Web Share Target） | Cookie セッション | multipart form の `url` ?? `text` ?? `title`（先に見つかったもの） | 未認証 401（本文なし）、文字列でない 400 `Invalid input`、取得失敗 400 `Failed to load page: {url}` |
| `POST /api/users/:userName/pages`（トークン API） | Bearer トークン | JSON `{ "url": string }` | 第 5 章 |

- 3 経路とも保存する URL は `PageInfo.fetch` が返す **最終 URL（redirect 追跡後）** であり、入力 URL ではない。
- 追加クライアント: iOS Shortcuts（外部の iCloud リンク）、Chrome 拡張（Chrome ウェブストアのリンク）、Alfred Workflow（`public/atodeyomu.alfredworkflow`）、cURL、Android の PWA 共有。いずれもトークン API または `/api/pages` を使う。Chrome 拡張と iOS ショートカットの実体はこのリポジトリに無く、実装詳細は不明。
- Alfred Workflow の `info.plist` には、`https://atodeyomu.morishin.me/api/users/${username}/pages` に `Content-Type: application/json` と `Authorization: Bearer ...` で `{"url": "{query}" }` を POST する curl スクリプトが含まれる（トークン値は記載しない）。レスポンスの扱いは未精査で不明。

### 3.3 ページ情報取得
第 7 章参照。

### 3.4 公開ページ・RSS
- 公開（`private = false`）ユーザーのページはログイン不要で閲覧可、検索エンジンにインデックス対象。
- RSS は `/[userName]/rss`（未読）と `/[userName]/rss?read=1`（既読）。ヘッダーに RssDialog（URL のコピー等）がある。
- RSS 詳細は第 6 章。

### 3.5 公開/非公開切替
- 本人のヘッダーから `ChangeVisibilityDialog` 経由で `requestChangeVisibility`。
- 非公開時: `/[userName]` と `GET /api/users/:userName/pages` は本人以外 404、RSS は全員 404、sitemap から除外、metadata は noindex。

### 3.6 プロフィール画像
- 本人が `ProfileSettingsDialog` から画像をアップロード（Server Action、Vercel Blob、`access: "public"`、ファイル名 `{name}-{epochMs}.{ext}`）。
- 初期値は Google プロフィール画像の URL（`profile()` で `image: profile.picture`）。
- 古い Blob の削除処理は確認できなかった（不明、削除はしていないように見える）。
- Server Actions の body 上限は 5mb（`next.config.mjs`）。画像のサイズ・形式の検証コードは確認できなかった。

### 3.7 ユーザー名設定（welcome 画面）と初回登録
- 初回ログイン時、`profile()` が Google のメールのローカル部（`@` より前）から `name` を決定。同名が既存、または禁止名（`["welcome"]`）の場合は `-{cuid2 の 6 文字}` を付与。
- `personalAccessToken` も初回に 40 文字の hex（`randomBytes(20).toString("hex")`）で自動生成。
- `registerCompleted` の初期値は false。`/` または `/[userName]` を開くと `/welcome` へ強制 redirect。
- `/welcome` でユーザー名を選ぶ。バリデーションは `[a-zA-Z0-9_-]` のみ許可（不正だと英語固定のエラー文 "Invalid character in user name. Use [a-zA-Z0-9_-]."）。`User.name` の unique 違反などの DB エラーは「This name is already taken.」（i18n）を返す（実際はあらゆる DB エラーが同メッセージになる）。
- 文字数制限・空文字禁止・予約語チェック（`welcome`, `en`, `api` 等）は `UpdateUserNameFormAction` に確認できなかった。空文字が通るかどうかは不明（正規表現は空文字にマッチしないため通過しうる）。
- `/welcome` には退会（`DeleteUserForm` → `requestDeleteUser`）もある。ユーザー削除は Cascade で `Account`/`Session`/`Page` も削除。
- 登録後のユーザー名変更: `ProfileSettingsDialog` に「Are you sure to update username?」の confirm があり、ユーザー名を更新できる UI が存在する（同じ `requestUpdateUserName` を使うかは精査しておらず、詳細は不明）。

### 3.8 アクセストークン管理
- `ApiUsageDialog` で自分の token を表示・コピー、再生成（confirm あり。旧トークンは無効化）。cURL 例、iOS ショートカット、Android 共有、Chrome 拡張、Alfred の手順を表示。

### 3.9 i18n
第 11 章参照。

### 3.10 ランディング
- `LandingContent.tsx`（未ログイン時の `/`, `/en`）。「See Example」リンクは `/morishin`（作者のユーザーページ）を指す。

### 3.11 認証・セッション
- 第 1 章および第 8 章参照。ログインは `/api/auth/signin` へのリンク。

## 4. DB

`prisma/schema.prisma`（provider: `postgresql`、`url = env("DATABASE_URL")`、`directUrl = env("DIRECT_URL")`）と、`db/migrate` が生成する `db/schema.sql` に基づく。両者の内容は一致している。

### 4.1 User

| カラム | 型（SQL） | Null | デフォルト | 備考 |
|---|---|---|---|---|
| id | TEXT | NOT NULL | cuid()（Prisma 側生成。SQL 側に default なし） | PK |
| name | TEXT | NOT NULL | — | UNIQUE (`User_name_key`) |
| email | TEXT | NOT NULL | — | UNIQUE (`User_email_key`) |
| emailVerified | TIMESTAMP(3) | NULL | — | |
| image | TEXT | NULL | — | |
| private | BOOLEAN | NOT NULL | false | |
| personalAccessToken | TEXT | NOT NULL | — | 平文保存。ユニーク制約なし |
| registerCompleted | BOOLEAN | NOT NULL | false | |
| createdAt | TIMESTAMP(3) | NOT NULL | CURRENT_TIMESTAMP | |
| updatedAt | TIMESTAMP(3) | NOT NULL | —（`@updatedAt`、Prisma 側設定） | |

リレーション: `accounts`, `sessions`, `pages`。

### 4.2 Account（NextAuth）

| カラム | 型 | Null |
|---|---|---|
| userId | TEXT | NOT NULL |
| type | TEXT | NOT NULL |
| provider | TEXT | NOT NULL |
| providerAccountId | TEXT | NOT NULL |
| refresh_token | TEXT | NULL |
| access_token | TEXT | NULL |
| expires_at | INTEGER | NULL |
| token_type | TEXT | NULL |
| scope | TEXT | NULL |
| id_token | TEXT | NULL |
| session_state | TEXT | NULL |
| createdAt | TIMESTAMP(3) | NOT NULL（default CURRENT_TIMESTAMP） |
| updatedAt | TIMESTAMP(3) | NOT NULL |

- PK: 複合 `(provider, providerAccountId)`（`Account_pkey`）。`id` カラムは無い。
- FK: `userId` → `User.id` ON DELETE CASCADE ON UPDATE CASCADE。
- `userId` へのインデックスは無い（`db/schema.sql` に CREATE INDEX なし）。

### 4.3 Session（NextAuth）

| カラム | 型 | Null |
|---|---|---|
| sessionToken | TEXT | NOT NULL（UNIQUE: `Session_sessionToken_key`） |
| userId | TEXT | NOT NULL |
| expires | TIMESTAMP(3) | NOT NULL |
| createdAt | TIMESTAMP(3) | NOT NULL（default CURRENT_TIMESTAMP） |
| updatedAt | TIMESTAMP(3) | NOT NULL |

- PK なし（`db/schema.sql` の `CREATE TABLE "Session"` に PRIMARY KEY が無い。Prisma モデルも `@id` 無し、`sessionToken` が `@unique` のみ）。
- FK: `userId` → `User.id` ON DELETE CASCADE ON UPDATE CASCADE。

### 4.4 VerificationToken（NextAuth）

| カラム | 型 | Null |
|---|---|---|
| identifier | TEXT | NOT NULL |
| token | TEXT | NOT NULL |
| expires | TIMESTAMP(3) | NOT NULL |

- PK: 複合 `(identifier, token)`。Google のみのため実際に使われているかは不明（メールプロバイダ未使用）。

### 4.5 Page

| カラム | 型 | Null | デフォルト |
|---|---|---|---|
| id | TEXT | NOT NULL | cuid()（Prisma 側生成） |
| userId | TEXT | NOT NULL | — |
| url | TEXT | NOT NULL | — |
| title | TEXT | NOT NULL | — |
| description | TEXT | NOT NULL | — |
| image | TEXT | NULL | — |
| readAt | TIMESTAMP(3) | NULL | — |
| createdAt | TIMESTAMP(3) | NOT NULL | CURRENT_TIMESTAMP |

- PK: `id`。UNIQUE: `(userId, url)`（`Page_userId_url_key`）。FK: `userId` → `User.id` ON DELETE CASCADE ON UPDATE CASCADE。
- 明示的な追加インデックスは無い。一覧クエリ `WHERE userId AND readAt IS [NOT] NULL ORDER BY readAt DESC, createdAt DESC` に専用インデックスは無く、UNIQUE `(userId, url)` の userId 先頭の索引のみ利用可能。
- `updatedAt` は無い。

### 4.6 スキーマ運用
- `prisma migrate` は不使用。`db/migrate` が `prisma migrate diff --from-empty --to-schema-datamodel` で `db/schema.sql` を生成し、`psqldef`（`--enable-drop-table`）でローカル DB に適用し、`prisma generate` を実行。
- 本番へのスキーマ適用は手動。`deploy.sh` の psqldef 部分はコメントアウト（理由コメント: sqldef/sqldef#451）。本番に実際にどう適用したかの履歴は不明。
- 日時カラムはすべて `TIMESTAMP(3)`（タイムゾーン無し、UTC 前提）。
- `prisma/seed.ts`: ユーザー `alice`（`personalAccessToken` はダミー値）に 200 件のダミーページを作成。

## 5. トークン API の仕様（変更不可の契約）

iOS ショートカット等の外部クライアントが使用中。以下は `src/app/api/users/[userName]/pages/route.ts` の `POST` の現行挙動を忠実に記述したもの。

### 5.1 リクエスト

- メソッド/パス: `POST /api/users/{userName}/pages`
- `{userName}`: `User.name`（完全一致）。ホストは本番で `https://atodeyomu.morishin.me`。
- ヘッダー: `Authorization: Bearer {personalAccessToken}`、`Content-Type: application/json`
  - トークン抽出は `authorization?.replace("Bearer ", "")`。つまり **最初の `"Bearer "` 部分文字列を単純に除去する**（大文字小文字は区別、先頭一致の検証はしない）。`Bearer ` が無くてもトークン文字列そのものが一致すれば認証通過する。
  - 比較は `token !== user.personalAccessToken`（通常の文字列比較。定数時間比較ではない）。
  - ヘッダー欠落時 `token` は `undefined` となり不一致で 401。
- ボディ（JSON）: `{ "url": "https://example.com" }`
  - `request.json()` で解析。`body.url` の型検証は無い。JSON として不正な場合は例外が try/catch の外で発生するため、Next.js 既定の 500 になると推測されるが、実際の応答は未確認（不明）。
  - `url` が未指定・非文字列の場合の挙動: `PageInfo.fetch(undefined)` が例外を投げ、下記 500 になる見込み。実機での確認はしていない（不明）。

### 5.2 処理順序
1. `userName` でユーザーを検索。無ければ `notFound()`（404、Next.js の not-found 応答。本文は HTML の可能性があるが未確認）。
2. トークン照合。不一致なら 401（ボディ空）。**ユーザー不在（404）とトークン不一致（401）でステータスが異なる**（ユーザー名の存在が判別できる）。
3. `request.json()` の解析。
4. `PageInfo.fetch(body.url)`。失敗時 500。
5. `(userId, 最終URL)` で upsert。
6. 201 で返却。

### 5.3 レスポンス

| 状況 | ステータス | ボディ | Content-Type |
|---|---|---|---|
| 成功（新規作成・更新のどちらでも） | 201 | JSON（`JSON.stringify(page, null, 2)`、インデント 2） | `application/json` |
| ユーザー不在 | 404 | Next.js の notFound 応答 | 不明 |
| トークン不一致/欠落 | 401 | 空（`null`） | 指定なし |
| ページ取得失敗（`PageInfo.fetch` が例外） | 500 | テキスト `Failed to fetch the page` | 指定なし（text/plain 既定） |

成功時 JSON のフィールド（Prisma の `select`）:

```
{
  "id": string,
  "url": string,          // redirect 追跡後の最終 URL
  "title": string,        // 取得できなければ ""
  "description": string,  // 取得できなければ ""
  "image": string | null, // og:image または link[rel=icon] の絶対 URL
  "createdAt": string     // ISO 8601（JSON シリアライズ時の Date）
}
```

- `userId` / `readAt` はレスポンスに含まれない。
- 既存ページを再追加した場合も 201（200 ではない）。レスポンスの `createdAt` は更新後の値。
- upsert の update 側: `title`, `description`, `image` を再取得値で上書き、`createdAt = 現在時刻`、`readAt = null`。

### 5.4 同一パスの GET（参考）
- `GET /api/users/{userName}/pages?read=0|1&page=N&perPage=M`: 第 10 章参照。レスポンスは `{ "pages": [...], "totalCount": number }`、各 page は `id, userId, url, title, description, image, readAt, createdAt`（日時は ISO 文字列、`image` 欠損は null）。Content-Type `application/json`、ステータス 200。

### 5.5 利用が確認できたクライアント
- `ApiUsageDialog` の cURL 例: `curl -X POST {origin}/api/users/{name}/pages -H "Content-Type: application/json" -H "Authorization: Bearer {token}" -d '{"url": "https://example.com" }'`
- Alfred Workflow（同形式の curl）。
- iOS ショートカット（iCloud 共有リンク）と Chrome 拡張（Chrome ウェブストア）は外部配布物で、実際のリクエスト内容（レスポンス解釈を含む）はリポジトリから確認できない。**どのフィールド（例えば `title`）をレスポンスから読んでいるかは不明**。再構築時はレスポンスのフィールドを全て維持することが安全。

## 6. 公開ページ・RSS・SEO

### 6.1 locale 判定（`src/lib/i18n/locale.ts`）
優先順:
1. リクエストヘッダー `x-pathname`（middleware が付与）が `/en` または `/en/` 始まり → `"default"`（英語）。
2. `Accept-Language` ヘッダーが無い → `"ja"`（Googlebot が送らないため日本語をインデックスさせる意図。コメントで明記）。
3. `Accept-Language` の最初の言語タグが `ja` で始まる → `"ja"`。q 値は考慮せず、カンマ区切りの先頭のみ見る。
4. それ以外 → `"default"`（英語）。

### 6.2 ルート layout の metadata（`src/app/layout.tsx`）
- `metadataBase`: `https://atodeyomu.morishin.me`（定数 `SITE_URL`）。
- title: default は `i18n("ato de yomu")`（ja: 「あとで読む」）、template `%s | {title}`。
- description: 英語キー "Save web pages to read later, ..." を i18n。
- keywords: 日本語・英語の固定リスト（あとで読む、reading list app、Pocket alternative 等）。authors/creator/publisher: `morishin`。
- alternates: canonical `/`、languages `ja: /`, `en: /en`, `x-default: /`。`types: { "application/rss+xml": [] }`。
- openGraph: type website、siteName、url、locale（`ja_JP`/`en_US`）、画像 `/og-image-ja.png`（ja）/ `/og-image.png`（en）、630x630。
- twitter: `summary_large_image`。
- robots: index/follow true、googleBot: `max-image-preview: large`, `max-snippet: -1`。
- manifest: ja なら `/manifest-ja.json`、それ以外 `/manifest.json`。
- `<html lang>`: ja なら `ja`、それ以外 `en`。
- layout は全ページで `auth()` を呼ぶ（動的レンダリング）。

### 6.3 `/en`
- title absolute: `ato de yomu — read it later app`、独自 description、canonical `/en`、languages 同上、openGraph（title, description, url `https://atodeyomu.morishin.me/en`, locale `en_US`）。

### 6.4 `/[userName]`（`generateMetadata`）
- 英数字・`_`・`-` 以外を含む、またはユーザー不在 → `notFound()`。**非公開ユーザーでも metadata 生成時は 404 にならない**（ページ本体で 404 になる）。metadata には `robots: { index: false, follow: false }` が付くが、本人以外は本体が 404。
- title: `{username}'s unreads` / `{username}'s reads`（`?read=1` で既読。i18n）。ページ本体の `<title>` は template で ` | ato de yomu` が付く。
- description: ja `「{userName} さんのあとで読むリスト。未読・既読のウェブページを ato de yomu で管理しています。」` / 英語 `「{userName}'s reading list on ato de yomu — web pages saved for later, tracked as unread and read.」`
- canonical: `/{userName}`（`?read=1` でも同一）。公開ユーザーのみ RSS の alternate link（`/{userName}/rss`、title `{userName} — ato de yomu RSS`）。
- robots: 非公開 `index:false, follow:false`、公開 `index:true, follow:true`。
- openGraph: title `{title} | ato de yomu`、画像は `user.image`（無ければ locale 別の og-image）、630x630。twitter: `summary`。

### 6.5 `/welcome`
- `robots: noindex, nofollow`。

### 6.6 robots.txt（`src/app/robots.ts`）
- `User-agent: *`、`Allow: /`、`Disallow: /api/`, `/welcome`。
- `Sitemap: https://atodeyomu.morishin.me/sitemap.xml`、`Host: https://atodeyomu.morishin.me`。

### 6.7 sitemap.xml（`src/app/sitemap.ts`）
- `revalidate = 3600`。
- `/`（weekly, priority 1）、`/en`（weekly, 0.9）、それぞれ `alternates.languages`（ja/en）付き。
- `private = false` かつ `registerCompleted = true` のユーザーの `/{name}`（daily, 0.6、`lastModified = User.updatedAt`）。ページ作成・更新は `User.updatedAt` に影響しないため、`lastModified` はページ追加を反映しない（コードからの推論。`User` の更新時のみ変わる）。

### 6.8 RSS（`/[userName]/rss`）
- `read` クエリ: `Boolean(Number(...))`。`1` で既読、それ以外（未指定含む）は未読。
- ユーザー不在または非公開 → `notFound()`。
- ページは全件（ページング無し、件数制限無し）。並び順: `readAt desc, createdAt desc`。
- feed title: `{username}'s unreads` または `{username}'s reads`（i18n）+ ` | ` + `ato de yomu`（i18n。locale は第 6.1 節の判定）。
- `site_url`: リクエストの `protocol//host`、`feed_url`: リクエストの完全 URL。
- item: `title`, `description`, `url`（保存した URL そのもの）, `date`（既読: `readAt ?? createdAt`、未読: `createdAt`）。`guid` は設定していない（`rss` パッケージの既定挙動に依存。結果は不明）。
- Content-Type: `application/rss+xml; charset=utf-8`、`xml({ indent: true })`。

## 7. ページ情報取得ロジック（`src/lib/PageInfo.ts`）

`PageInfo.fetch(url: string)` が `{ url, title, description, image }` を返す（`title/description/image` は `string | null`）。

### 7.1 取得とリダイレクト追跡
- Node 組み込みの `fetch` を `redirect: "manual"` で使い、自前で追跡する。理由コメント「To follow redirects with cookies」（自動 redirect では途中の Set-Cookie が次リクエストに引き継がれないため）。
- 上限 20 回（`redirectLimit = 20`、ループ回数）。ステータス 300 以上 400 未満で `Location` を取り、`new URL(location, nextUrl).href` で相対 URL を解決して次へ。`Location` が無い場合はループを抜け、html が null のままなので `Failed to fetch HTML` を throw。
- 20 回 redirect し続けた場合も html が null のため同様に throw。
- 最終的な非 3xx レスポンス（4xx / 5xx を含む）の本文を `res.text()` で取得して使う。**HTTP ステータスの成否は確認しない**（404 ページや 5xx のエラーページの title も保存されうる）。html が空文字の場合は `!html` で throw。
- 送信ヘッダー: `Accept: text/html`、`Accept-Language: ja,en;q=0.8`、`User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36`、`Cookie`（下記）。
- タイムアウト、レスポンスサイズ上限、Content-Type の確認、文字コード処理（`res.text()` は UTF-8 前提）は無い。URL のプロトコル検証（http/https 以外の拒否）やプライベート IP の拒否（SSRF 対策）も無い。
- 入力 URL の形式検証無し。`fetch` が不正 URL で例外を投げ、呼び出し側が処理失敗として扱う。

### 7.2 Cookie の扱い
- `cookies` は 3xx 応答のたびに `res.headers.getSetCookie()` の結果で **置き換え**（累積しない）。
- 次リクエストの `Cookie` ヘッダーは `cookies.join("; ")`。`getSetCookie()` は `Set-Cookie` 行の全文（`name=value; Path=...; Expires=...` など属性を含む）を返すため、属性もそのまま Cookie ヘッダーに載せている。Domain/Path/有効期限による絞り込みはしない。初回は空文字の Cookie ヘッダー。
- 3xx でない最終応答の Set-Cookie は使わない。

### 7.3 HTML 解析（happy-dom の利用箇所はここのみ）
- `new Window({ url: finalUrl, settings: { disableComputedStyleRendering, disableCSSFileLoading, disableJavaScriptEvaluation, disableJavaScriptFileLoading: すべて true } })`。`document.write(html)` で解析し、最後に `happyDOM.close()`。
- **title**: `head > title` の `textContent`、無ければ `meta[property="og:title"]` の `content`。（`textContent` の trim はしない。`<title>` が空要素の場合は空文字となり、`??` により og:title へは fallback しない。title 無しは null のまま呼び出し側で `""` に変換）
- **description**: `meta[name="description"]` の `content`、無ければ `meta[property="og:description"]`。
- **image**: `meta[property="og:image"]` を `new URL(value, finalUrl).href` で絶対化したもの、無ければ `link[rel="icon"]` の `href`（絶対化）。`link[rel="icon"]` は完全一致のため `rel="shortcut icon"` や `apple-touch-icon` は対象外。`document.querySelector` を使うので head 外の link も対象。
- og:image / og:title / og:description は `document.head.querySelector` で `head` 内のみ検索。
- `<meta>` の属性値比較は大文字小文字を区別（`name="Description"` は不一致）。
- 呼び出し側は null を `title ?? ""`, `description ?? ""`、`image` は null のまま保存。

### 7.4 保存する URL
- 保存 URL は最終 URL（`finalUrl = nextUrl`）。`<link rel="canonical">` や `og:url` は使わない。
- 注意: 最終 URL のクエリ文字列・フラグメントはそのまま。フラグメントは `fetch` 時に送られないが `nextUrl` には元の入力が残る（入力に `#...` があればそのまま保存されると考えられる。実機未確認）。

## 8. 外部サービス依存

| サービス | 用途 | 設定箇所 |
|---|---|---|
| Google OAuth | ログイン（唯一のプロバイダ） | `src/lib/auth/auth.config.ts`（`AUTH_PROVIDER_GOOGLE_CLIENT_ID`, `AUTH_PROVIDER_GOOGLE_CLIENT_SECRET`）。`profile()` で `id: profile.sub`、`email`、`picture`、`name` を導出 |
| PostgreSQL | アプリ DB。`DATABASE_URL`（接続プーリング用コメント付き）と `DIRECT_URL`（直接接続）を Prisma が使用 | `prisma/schema.prisma` |
| Supabase | 依頼文で挙げられていたが、リポジトリ内に Supabase への言及（コード・設定・README・`.env.example`）は見つけられなかった。`DATABASE_URL`/`DIRECT_URL` のコメント（プーリング/直接）は Supabase 等を想定した構成にも見えるが、本番 DB が何かは不明 | — |
| Vercel ホスティング | デプロイ。region `hnd1` | `vercel.json`（`regions: ["hnd1"]`、`installCommand: npm install --legacy-peer-deps`、`buildCommand: ./deploy.sh`） |
| Vercel Blob | プロフィール画像保存（`access: "public"`） | `@vercel/blob` の `put()`。`ProfilePictureFormAction.ts` と `api/users/[userName]/picture/route.ts`。トークン `BLOB_READ_WRITE_TOKEN` は `.env.example` に記載があるが、コード内に `process.env` 参照はない（`@vercel/blob` が暗黙に読む） |
| Vercel Analytics | アクセス解析 | `@vercel/analytics/react` の `<Analytics />`（`layout.tsx`） |
| Vercel Speed Insights | パフォーマンス計測 | `@vercel/speed-insights/next` の `<SpeedInsights />`（`layout.tsx`） |
| Chrome ウェブストア | 外部の Chrome 拡張「atode yomu client」への案内リンク | `ApiUsageDialog.tsx`（拡張自体はこのリポジトリに無い） |
| iCloud ショートカット | iOS ショートカット配布リンク | `ApiUsageDialog.tsx`（実体はこのリポジトリに無い） |
| Alfred | Workflow ファイル配布 | `public/atodeyomu.alfredworkflow`（zip。`info.plist` ほか） |

補足:
- `next.config.mjs`: `images.unoptimized: true`、`serverActions.bodySizeLimit: '5mb'`、`@next/bundle-analyzer`（`ANALYZE=true` で有効）。
- 外部ホストの画像（og:image、Blob）は `next/image` の最適化を使わない設定。UI 上のページサムネイルは `PageListItem.tsx` 内で自前のコンポーネントを使用（`ApiUsageDialog.tsx` の静的画像のみ `next/image`）。
- Sentry 等のエラー監視、メール送信、ログサービスの利用は確認できなかった。
- Vercel のプロジェクト設定（環境変数の実値、ドメイン、Preview 設定等）はリポジトリ外のため不明。

## 9. 環境変数（名前のみ）

| 名前 | 用途 | 参照箇所 |
|---|---|---|
| `DATABASE_URL` | Prisma の接続 URL（プーリング用） | `prisma/schema.prisma` |
| `DIRECT_URL` | Prisma の直接接続 URL | `prisma/schema.prisma` |
| `NEXTAUTH_SECRET` | next-auth のセッション/JWT 署名・暗号化用シークレット（next-auth が暗黙に読む） | `.env.example`。コード内参照なし。`.env.example` に値が入っているので、再構築の際は本番に使わないこと |
| `NEXTAUTH_URL` | `.env.example` に無く、コード内参照も無い。本番設定は不明（Vercel では自動推定される場合がある） | 不明 |
| `AUTH_PROVIDER_GOOGLE_CLIENT_ID` | Google OAuth クライアント ID | `auth.config.ts` |
| `AUTH_PROVIDER_GOOGLE_CLIENT_SECRET` | Google OAuth クライアントシークレット | `auth.config.ts` |
| `AUTH_PROVIDER_GITHUB_CLIENT_ID` / `AUTH_PROVIDER_GITHUB_CLIENT_SECRET` | `.env.example` にあるが、コードに GitHub プロバイダは無く未使用（残骸と思われる） | `.env.example` のみ |
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob の読み書きトークン（`@vercel/blob` が暗黙に参照） | `.env.example` |
| `POSTGRES_USER`, `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_PASSWORD`, `POSTGRES_DATABASE` | ローカル Docker の Postgres 初期化（`compose.yml` の `env_file`）、`db/migrate` の psqldef 接続、`deploy.sh` のコメントアウト部 | `.env.example`, `db/migrate`, `compose.yml` |
| `NODE_ENV` | production のとき next-auth の cookie 名を `__Secure-` / `__Host-` 系に変更。dev では Prisma クライアントをグローバルに保持 | `auth.config.ts`, `prisma.ts` |
| `ANALYZE` | `true` でバンドルアナライザ有効化 | `next.config.mjs` |

## 10. 既知の挙動（ソースで確認できたもの）

- **upsert キー**: `(userId, url)`（`@@unique([userId, url])`）。キーとなる `url` は `PageInfo.fetch` の最終 URL。
- **再追加時の更新**（Web フォーム・`/api/pages`・トークン API の 3 経路）: `title`/`description`/`image` を再取得値で上書き、`createdAt` を現在時刻に更新、`readAt` を null に戻す（既読ページを再追加すると未読の先頭に戻る）。
- **「自分の未読に追加」**（`requestAddToMyUnread`）: 作成時はコピー元の title/description/image を使い、更新時は `createdAt = now`, `readAt = null` のみ（title 等は更新しない）。
- **ソート順**: `readAt desc, createdAt desc`（`fetchPages` と RSS）。PostgreSQL の `DESC` は NULL を先頭にするので、未読（readAt が null のみ）は実質 `createdAt desc`、既読は `readAt desc` が主。
- **ページング**: `page = Math.max(1, Number(page))`。`Number(null)` は 0 なので未指定は 1 になる。`Number("abc")` は NaN → `Math.max(1, NaN)` は NaN → `fetchPages` 内で `isNaN(page) ? 0 : ...` により先頭から。`perPage = Math.min(100, Math.max(1, Number(perPage)))`。未指定時は `Number(null)=0` → **1 件**（20 ではない）。`perPage=abc` の場合 NaN となり `take: NaN` になる（挙動不明、Prisma が例外を出す可能性）。範囲は `[1, 100]`。クライアントは常に `perPage=20` を送る。
- **`read` クエリ**: `Boolean(Number(value))`。`read=1` のみ既読扱い。`read=0`・未指定・非数値は未読。
- **totalCount**: 同じ条件の `count` を `prisma.$transaction` 内で同時取得。
- **非公開ユーザーの API**: GET は本人以外 404（`notFound()`）。トークン API の POST は `private` を見ない（トークンさえ合えば追加可）。
- **RSS**: 全件・ページング無し。非公開は 404。
- **ユーザー名の許可文字**: `[a-zA-Z0-9_-]`。ただし初回の自動生成名（メールのローカル部）にはこの検証を通しておらず、`.` や `+` を含む名前が生成されうる。その場合 `/[userName]` は `notFound()` になる（`userName.match(/[^a-zA-Z0-9_-]/)`）。ユーザーが `/welcome` で名前を決め直せば解消。この不整合の頻度は不明。
- **personalAccessToken**: 平文で DB に保存、40 文字 hex。再生成で旧トークン即時無効化。
- **認証セッション**: database strategy。`session` コールバックで `id, name, image, private, registerCompleted, personalAccessToken` を session.user に載せる（トークンがクライアントの session に含まれる）。
- **Cookie 名（production）**: `__Secure-next-auth.session-token`、`__Secure-next-auth.callback-url`、`__Host-next-auth.csrf-token`、`atodeyomu.next-auth.pkce.code_verifier`、`atodeyomu.next-auth.state`、`atodeyomu.next-auth.nonce`（`sameSite: lax`, `secure: true`）。dev は next-auth 既定。
- **redirect 先 URL の保存方針**: 入力 URL ではなく、redirect 追跡後の最終 URL を保存する（git log 上は「Fix unread add errors on redirecting sites」の修正で入った挙動。この件の詳細は commit 履歴を精査していないため不明）。
- **Web Share Target**: `/api/pages` は `url ?? text ?? title` の最初の文字列を URL として扱う。`text` に URL 以外の文字列が入る場合（Android の共有では text に URL が入るのが一般的）、取得失敗 400。
- **`/api/pages` と `Session`**: 成功時は redirect（Next.js の `redirect()`。既定ステータスは 307 だが POST への応答として実機での確認はしていない）。
- **ユーザー削除**: `onDelete: Cascade` により `Account`, `Session`, `Page` も削除。Vercel Blob のプロフィール画像は削除されない（削除コード無し）。
- **サムネイル**: 取得失敗時は `{origin}/favicon.ico`、さらに失敗でプレースホルダ（LinkIcon。git log の「Use LinkIcon for thumbnail placeholder」）。
- **`/[userName]` の大文字小文字**: `findUnique({ where: { name } })` で完全一致（case sensitive）。

## 11. PWA と i18n

### 11.1 PWA
- `public/manifest.json`（英語）と `public/manifest-ja.json`（日本語）。差分は `name` / `short_name` / `description` のみ。layout の `manifest` が locale で切り替える。
  - en: `name: "Add to unread"`, `short_name: "ato de yomu"`。ja: `name: "未読に追加"`, `short_name: "あとで読む"`。
  - 共通: `start_url: "/"`, `display: "standalone"`, `background_color`/`theme_color: "#fff"`, icons は `/icon-192.png`（192x192 の 1 つのみ）。
- **Share Target**: `action: "/api/pages"`, `method: "POST"`, `enctype: "multipart/form-data"`, `params: { title: "title", text: "text", url: "url" }`。`share_target` が `manifest-ja.json` にも存在するかは diff 結果から同一（差分は 3 項目のみ）。
- Service Worker: `public/sw.js` は install/activate でログ出力、`fetch` ハンドラは空（キャッシュ/オフライン対応なし）。`RegisterWorker.tsx` が `layout.tsx` から `navigator.serviceWorker.register("/sw.js")`。
- アイコン: `favicon.ico/png/svg`, `apple-touch-icon.png`, `icon-192.png`。`og-image.png` / `og-image-ja.png`。
- `public/privacy_policy.html` が存在（内容は未精査。どこからリンクされているかは不明）。

### 11.2 i18n
- ロケールは `"ja"` と `"default"`（英語）の 2 つ。
- `src/lib/i18n/strings.ts`（370 行）: 英語の文言をキーにしたフラットなオブジェクトで、値は `{ ja: "..." }`。エントリ数は約 113 件（行パターンによる概算。正確な数は不明）。`i18n(key, locale)` は `default` ならキーを返し、ja の訳が無ければキーを返す。`key` は型で `keyof typeof strings` に制限される。
- サーバー: `await locale()`、クライアント: `LocaleProvider` / `LocaleContext`。
- 一部は i18n を通さない文言あり（例: `UpdateUserNameFormAction` の "Invalid character in user name. ..." 、`ApiUsageDialog` の "Add a page via iOS share sheet" セクションタイトル、`aria-label` 類）。

## 12. テストと CI

- **テストスイート: 無し**（`package.json` に test スクリプト無し。テストファイル無し。CLAUDE.md でも明記）。
- **lint**: `npm run lint` = `tsc && next lint`。型チェックは別スクリプトが無く lint に含まれる。ESLint 設定（`.eslintrc.json`）: `next/core-web-vitals` + `next/typescript`、`import/order`（builtin → external → internal → parent → sibling → index、グループ間に空行、warn）、`@typescript-eslint/no-unused-vars`（warn、`_` 始まりは許可）、`unused-imports` プラグイン。`src/components/park-ui/**/*` と `src/lib/create-style-context.tsx` は ignore。
- **CI**: `.github` ディレクトリが無く、GitHub Actions 等のリポジトリ内 CI 設定は確認できなかった。Vercel 側の連携設定（Preview デプロイ、チェック）はリポジトリ外のため不明。
- **デプロイ**: Vercel が `npm install --legacy-peer-deps`（`postinstall` で `prisma generate`、`prepare` で `panda codegen`）→ `./deploy.sh`（`set -eux`、`npm run build` のみ。psqldef による DB 適用はコメントアウト）を実行。DB スキーマ適用は手動（本番手順の記録は不明）。
- ローカル: `docker compose up`（`.env` 必須）→ `npm i --legacy-peer-deps` → `./db/migrate`（psqldef が必要）→ `npm run dev`。`npx prisma db seed` で 200 件のダミーデータ。
- `--legacy-peer-deps` が必須（React 19 と `@next-auth/prisma-adapter` の peer 不一致）。

## 13. 不明点・確認できなかった点

1. 本番 DB の提供元（依頼文の Supabase が正しいか。リポジトリに言及なし）と、`DATABASE_URL` / `DIRECT_URL` の本番構成。
2. 本番の環境変数一覧（`NEXTAUTH_URL` を含む）と設定状況（Vercel プロジェクト設定はリポジトリ外）。
3. 本番 DB へのスキーマ適用の実際の手順と履歴（`deploy.sh` は無効化中）。
4. iOS ショートカット・Chrome 拡張が、トークン API のレスポンスのどのフィールドを読むか（実体がリポジトリ外）。
5. トークン API に不正な JSON、`url` 欠落・非文字列を送った場合の実際の応答（コードからは 500 系と推測されるが実行確認していない）。
6. トークン API で 404（ユーザー不在）の応答ボディと Content-Type。
7. RSS の `guid` の扱い（`rss` パッケージの既定挙動の実測はしていない）。
8. `ProfileSettingsDialog` のユーザー名変更の詳細（同一 Action を使うか、制約）と、`PageListItem` の「自分の未読に追加」ボタンの表示条件。
9. `/api/users/[userName]/picture` を呼ぶクライアントが存在するか（Server Action 経由のみで未使用の可能性）。
10. ユーザー名の予約語（`en`, `api`, `welcome` 以外）や長さ制限の有無。`/en` との衝突対処。空文字が通るか。
11. `perPage=abc`（NaN）指定時の実際の挙動。
12. 古いプロフィール画像 Blob の削除方針（削除コードは無いように見える）。
13. `Page` / `Session` / `Account(userId)` の追加インデックスを本番 DB に独自に作成している可能性（`db/schema.sql` と実 DB の差分は確認不可）。
14. `public/privacy_policy.html` の内容とリンク元。
15. `VerificationToken` テーブルが実際に使われているか（Google のみのため未使用と思われるが断定しない）。
16. redirect 先 URL 保存方針に至った経緯の詳細（git commit 履歴は未精査）。
17. `.env.example` に残る GitHub プロバイダ用の変数の経緯（コードでは未使用）。
18. Vercel のデプロイ設定のうち、リポジトリ外で行われる設定（ドメイン、Preview、Protection 等）。
19. `Alfred Workflow` がレスポンスをどう扱うか。
20. 入力 URL に含まれるフラグメント（`#...`）が保存 URL に残るかの実機確認。
