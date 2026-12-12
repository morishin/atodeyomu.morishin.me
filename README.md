# ato de yomu (あとで読む)

Save web pages to read later, track your reading history, and share your lists, or keep them private.

"ato de yomu" (あとで読む, ato de jomɯ) is Japanese for "Read later." The Japanese UI calls the service "あとで読む"; the English name stays "ato de yomu".

- app: https://atodeyomu.morishin.me
- blog post: https://blog.morishin.me/posts/2024/09/24/atodeyomu

This branch (`rebuild/cloudflare`) is the Cloudflare rebuild. The old Next.js app (Vercel + Supabase) remains on the `main` branch and is no longer served in production. The planning docs and work report were removed; the history stays in git.

## Stack

Hono 5 + `hono/jsx` (SSR), htmx 4, plain CSS, Cloudflare Workers (Static Assets), D1 + Drizzle ORM, R2 (profile pictures), Better Auth (Google sign-in only).

## Requirements

- Node.js >= 22.19.0
- A Google OAuth client for local sign-in (optional: `/dev/login` works without it)

## Local development

```sh
npm i
npm run db:migrate:local   # apply migrations/ to the local D1 (Miniflare)
```

Put local settings in `.dev.vars` (gitignored): `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, optional `DEV_LOGIN=1`.

```sh
npm run dev                                              # http://localhost:3000 (Google OAuth callback is registered for this port)
npx wrangler dev --local --port 3001 --var DEV_LOGIN:1  # with /dev/login, used by the tests
```

## Tests

There is no unit test suite; these are contract tests against a running dev server.

```sh
node test/public-urls/run.mjs --app http://localhost:3001   # RSS / robots.txt / sitemap.xml / reserved names / CSRF
npm run test:token-api -- --app http://localhost:3001       # token API (needs `npm run test:pageinfo:server` running)
npm run test:pageinfo -- http://localhost:3001              # page info extraction (needs `npm run test:pageinfo:server` running)
npm run lint                                                # tsc --noEmit
```

## Database schema

Edit `src/db/schema.ts`, run `npm run db:generate` to create SQL in `migrations/`, review it, then `npm run db:migrate:local`. Migrations are applied with `wrangler d1 migrations`, not `drizzle-kit migrate` / `push`. Production:

```sh
npx wrangler d1 migrations apply atodeyomu-rebuild --env production --remote
```

## Deploy

Production is the Worker `atodeyomu-rebuild` (`env.production` in `wrangler.jsonc`) on the Custom Domain `atodeyomu.morishin.me`, with D1 `atodeyomu-rebuild` and R2 `atodeyomu-rebuild-images`. Every remote command must pass `--env production`.

```sh
npx wrangler deploy --env production
```

Secrets (once, and when they change):

```sh
npx wrangler secret put BETTER_AUTH_SECRET --env production
npx wrangler secret put GOOGLE_CLIENT_ID --env production
npx wrangler secret put GOOGLE_CLIENT_SECRET --env production
```

The Google OAuth redirect URI for production is `https://atodeyomu.morishin.me/api/auth/callback/google`. Never set `DEV_LOGIN` in production.
