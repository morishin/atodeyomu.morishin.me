# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

This repository (`main`) is the Cloudflare version of "ato de yomu" (あとで読む, read-later service). It is live in production at https://atodeyomu.morishin.me (Worker `atodeyomu-rebuild`, `--env production`, Custom Domain; DNS is in Cloudflare). The old Next.js app (Vercel + Supabase) no longer serves production; it remains only in the git history of `main` (commit `b033bdf`). Service name: the Japanese UI says "あとで読む", the English name stays "ato de yomu". The planning docs (`docs/rebuild/`) were deleted; the history stays in git.

Stack: Hono 5 + `hono/jsx` (SSR) + htmx 4.0.2, plain CSS (no build step), Cloudflare D1 + Drizzle ORM, R2 (pictures), Wrangler, Better Auth 1.7.30 (Google only). Icons are Lucide as an SVG sprite (`public/icons/lucide-0.427.0.svg`, components in `src/views/icons.tsx`).

## Commands

- `npm i` — install (versions are pinned exactly).
- `npm run db:migrate:local` — apply `migrations/` to the local D1 (`wrangler d1 migrations apply atodeyomu-local --local`).
- `npm run dev` — `wrangler dev --local --port 3000` on http://localhost:3000. Port 3000 matters: the Google OAuth client accepts `http://localhost:3000/api/auth/callback/google`.
- `npm run db:generate` — regenerate SQL in `migrations/` from `src/db/schema.ts` (drizzle-kit generate).
- `npm run db:tables:local` — list tables in the local D1.
- `npm run lint` / `npm run typecheck` — `tsc --noEmit`.
- PageInfo comparison (old happy-dom vs new HTMLRewriter): `npm run test:pageinfo:server` (fixtures on :8790), then `npm run test:pageinfo -- http://localhost:<port>` against a dev server started with `DEV_LOGIN=1` (e.g. `npx wrangler dev --local --port 3001 --var DEV_LOGIN:1`). It calls `/dev/page-info` and compares with `test/pageinfo/golden.json`. Regenerate the golden only with the old app checked out: `OLD_REPO=<old checkout> npm run test:pageinfo:golden`.
- Known gap: `test:token-api` and `test:pageinfo` have not been re-run since the latest UI changes (re-running them against the old app needs a checkout of commit `b033bdf`; the goldens are in `test/*/golden.json`).
- Token API contract test (T1–T13 + malformed bodies): with the fixture server running (`npm run test:pageinfo:server`) and a dev server on e.g. port 3001 (`npx wrangler dev --local --port 3001`), run `npm run test:token-api -- --app http://localhost:3001`. It seeds the users `tokentest` / `tokentestprivate` in the local D1 (via `wrangler d1 execute --local`), checks the contract, and compares with `test/token-api/golden.json`. Re-record the golden only against the old app running locally: `OLD_PG_URL=<local libpq URL> OLD_PG_SCHEMA=<schema> node test/token-api/run.mjs --target old --app <old app> --record`.

- Public URL contract test (T21–T32 + reserved names / CSRF): with a dev server started with `DEV_LOGIN=1` (e.g. `npx wrangler dev --local --port 3001 --var DEV_LOGIN:1`), run `npm run test:public-urls -- --app http://localhost:3001`. It seeds `pubtest` / `pubtestprivate` / `pubtestunreg` in the local D1 and compares RSS / robots.txt / sitemap.xml with `test/public-urls/golden.json`. Regenerate the golden (from the old app's `rss` package and Next.js serializers; the old app is not started) with `OLD_REPO=<old checkout with node_modules> npm run test:public-urls:golden`.

## Development flow

Environments: production is `env.production` (Worker `atodeyomu-rebuild`, D1 `atodeyomu-rebuild`, R2 `atodeyomu-rebuild-images`). The preview is a Worker Preview of that same Worker (Worker Previews is enabled, `previews_enabled: true`), configured by `env.production.previews` in `wrangler.jsonc` (vars, D1 `atodeyomu-preview`, R2 `atodeyomu-preview-images`). `env.preview` has been removed. Both are deployed by Cloudflare Workers Builds connected to this repository.

The preview is a single shared one: its deploy command is `npx wrangler preview --env production --name staging`, and the fixed `--name` means every non-`main` branch push overwrites the same Worker Preview `staging` (https://staging-atodeyomu-rebuild.morishin.workers.dev). This differs from the standard `wrangler preview` (no `--name`), which creates one preview per branch name. Per-branch URLs are not used because only one Google OAuth redirect URI is registered.

1. Make changes on a branch (`feat/...`, `fix/...`) and open a PR. Create PRs as Draft.
2. Pushing a branch other than `main` makes Workers Builds create or update the Worker Preview `staging` (`npx wrangler preview --env production --name staging`). The URL is https://staging-atodeyomu-rebuild.morishin.workers.dev. Write this URL in the PR description. Google sign-in works there (its redirect URI is registered once for this fixed URL).
3. The user checks the change on the preview. Once the user says OK, mark the PR as Ready and merge it into `main`. Never merge without the user's OK.
4. Merging into `main` makes Workers Builds deploy to production (`atodeyomu-rebuild`, `npx wrangler deploy --env production`).
5. D1 migrations: apply them to the preview D1 first and check them there (`npx wrangler d1 migrations apply atodeyomu-preview --remote -c wrangler.preview-migrations.jsonc`; the `previews` block cannot be targeted by D1 commands). After the PR is merged into `main`, Workers Builds runs `npm run deploy:production`, which applies the production D1 migrations first and then deploys. So merging into `main` is the approval for the production migration; check the migration on preview before merging. Do not merge two PRs with migrations within a short time (concurrent builds are unverified); wait for the first deploy to finish.
6. The preview D1 and the production D1 are separate (the preview D1 started as a copy of production data on 2026-12-13). Data created on the preview never affects production.
7. Only one branch can be checked at a time: `staging` shows whichever branch was pushed last. If several PRs need checking at the same time, ask the user how to proceed.
8. Preview secrets (`BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`) are managed with `wrangler preview secret` (or the Preview settings in the dashboard), not `wrangler secret put`.

## Rules

- Local by default: the top-level config in `wrangler.jsonc` is local-only. Always pass `--local` to local D1 commands. Production is `env.production` (Custom Domain `atodeyomu.morishin.me`, also workers.dev; D1 `atodeyomu-rebuild`, R2 `atodeyomu-rebuild-images`): every remote command must pass `--env production`, e.g. `npx wrangler deploy --env production`, `npx wrangler d1 migrations apply atodeyomu-rebuild --env production --remote`. The dashboard Deploy command for production is `npm run deploy:production` (run by CI on merge; never run it from a local shell unless the user asks, because it changes production D1). Deploy and remote changes only when the user asks for them. Never touch the pre-existing Cloudflare resources (`reading-list-*`, and the other Workers).
- Secrets for production: `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` via `wrangler secret put --env production`. The production Google OAuth client is separate from the dev one (`atodeyomu-dev`); its redirect URI is `https://atodeyomu.morishin.me/api/auth/callback/google`. `DEV_LOGIN` must never be set in production. Existing users were migrated from Supabase on 2026-12-13 (sessions were not moved, so they sign in with Google again).
- Schema changes: edit `src/db/schema.ts` → `npm run db:generate` → review the generated SQL → `npm run db:migrate:local`; for production, only when the user asks: `npx wrangler d1 migrations apply atodeyomu-rebuild --env production --remote`. Only `migrations/0000_init.sql` exists so far. Never edit or rename an already-applied migration; add a new one. Don't use `drizzle-kit migrate` / `push`. Expand/contract rule: adding a nullable column or a new table is safe in one PR; adding NOT NULL without a default, dropping columns, renaming, or changing types must be split into an expand (add) PR and a contract (remove) PR. drizzle-kit may generate table-rebuild SQL (CREATE new table, copy, DROP, RENAME): review the generated SQL and apply it to the preview D1 first, because D1 needs foreign keys handled carefully.
- Secrets for local dev go in `.dev.vars` (gitignored). Never commit them. Keys: `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` (`http://localhost:3000`), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, optional `DEV_LOGIN=1`.
- i18n: `src/i18n.ts` (`detectLocale`, `t(key, locale, vars)`; keys are the English text, as in the old `strings.ts`). The locale is on `c.var.locale`. Every user-facing string goes through `t()`.
- `<head>` metadata: `src/views/meta.ts` builds the merged result of the old Next.js layout + page metadata (`layoutMeta`, `enLandingMeta`, `userPageMeta`, `noindexMeta`); pass it as `c.render(..., { meta })`. `SITE_URL` is the fixed production origin, like the old `metadataBase`.
- RSS / robots.txt / sitemap.xml: `src/feeds.ts` (byte-compatible with the old output; checked by `test:public-urls`).
- Usernames: `src/reserved-names.ts`. Add a name there when adding a top-level route or a file in `public/`.
- CSRF: every HTML form POST route gets `csrf()` from `hono/csrf` (`/welcome*`, `/logout`, `/:userName/pages*`, `/:userName/settings/*`). `/api/*` does not (token / Share Target clients; the session cookie is SameSite=Lax).
- Settings of the signed-in user (old Header dialogs): `src/account.tsx` — visibility, username, profile picture, token rotation under `POST /:userName/settings/*`. The dialogs are HTML `popover` elements opened by `popovertarget` buttons (no client JS). Shared view helpers (toast, `<hx-partial>`): `src/views/ui.tsx`. User row updates: `src/users.ts`. Account deletion is `POST /welcome/delete` ("Cancel creating account", the old app's only delete path).
- Profile pictures: R2 binding `IMAGES` (local bucket `atodeyomu-rebuild-local-images`, Miniflare under `.wrangler/`). `src/images.ts` validates (≤ 5 MiB; JPEG/PNG/GIF/WebP by magic bytes, no SVG), stores `{name}-{ms}.{ext}`, and serves `GET /images/:key`. `User.image` = `${IMAGES_PUBLIC_BASE_URL or origin + "/images"}/{key}`. Upload paths: the profile dialog (`POST /:userName/settings/picture`, multipart `image`) and the old raw-body API `POST /api/users/:userName/picture`. Never touch a remote bucket.
- List tabs (Unread / Read) are htmx swaps (`hx-get` + `hx-push-url`, `src/user-page.tsx`); the tab underline animates with a view transition. The menus are `popover` elements; there is no close animation.
- Optional vars (not in `wrangler.jsonc` yet): `IMAGES_PUBLIC_BASE_URL` (R2 custom domain), `CF_WEB_ANALYTICS_TOKEN` (adds the Cloudflare Web Analytics beacon). Test locally with `--var NAME:value`.
- Service Worker: the renderer adds one inline script that registers `/sw.js` (scope `/`) on every page, like the old `RegisterWorker`.
- Pages: `src/pages/page-info.ts` (fetch + HTMLRewriter extraction, see its header for the old-behavior notes), `src/pages/repository.ts` (queries; `addPage()` is the shared add path), `src/user-page.tsx` (`/:userName` + htmx actions, mounted last), `src/api.ts` (`/api/*` except auth).
- Auth: `src/auth.ts` (`createAuth(env)` per request). `c.var.user` / `c.var.session` are set by middleware in `src/app.tsx` (null when signed out). First sign-in logic lives in `databaseHooks.user.create.before`. `personalAccessToken` has `returned: false` — read it from the DB, not from the session.
- `/dev/login` (`src/dev-login.tsx`) signs in without Google, only when `DEV_LOGIN=1` and the host is localhost. Put `DEV_LOGIN` in `.dev.vars` only — never in `wrangler.jsonc` vars.
- Bindings are accessed through `c.env` (`src/env.ts`); `process.env` is not available.
- JSX must live in `.tsx` files. `src/index.ts` is the Worker entry and re-exports the app from `src/app.tsx`.
- `public/` is served as Static Assets at the same paths as the old app (`/manifest.json`, `/sw.js`, icons, ...). Don't move those files. `html_handling` is `"none"` so files are served only at their exact path (like Next.js).
- CSS: `public/styles/app.css`, theme via CSS variables, dark mode via `prefers-color-scheme`. Bump `CSS_VERSION` in `src/views/renderer.tsx` when the CSS changes.
- htmx is vendored as `public/vendor/htmx-4.0.2.min.js` (copied by `npm run vendor:htmx`). npm `latest` of htmx.org is 2.x — always install `htmx.org@4.0.2` explicitly. Follow the htmx 4 docs (not 2.x).
