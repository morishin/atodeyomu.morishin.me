# 作業報告: ato de yomu の Cloudflare 再構築

## 結果

- 本番 URL: https://atodeyomu-rebuild.morishin.workers.dev （新規 Worker `atodeyomu-rebuild`）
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

## 残る作業

1. **Google ログインのリダイレクト URI を追加（あなたの作業）**
   Google Cloud Console の OAuth クライアントに次を追加してください。
   `https://atodeyomu-rebuild.morishin.workers.dev/api/auth/callback/google`
   追加するまで Google ログインは失敗します。
2. **wrangler.jsonc のコミット（判断待ち）**
   `env.production` を追加した変更が未コミットです。確認後にコミットします。
3. **プロジェクトの CLAUDE.md の更新**
   「deploy しない」と書かれた箇所を、本番の手順（`--env production` を付ける）に直す必要があります。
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
