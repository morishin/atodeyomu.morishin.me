# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

This branch (`rebuild/cloudflare`) is the in-progress rebuild of "ato de yomu" (read-later service) on Cloudflare Workers. The old Next.js app lives on `main` (and in this branch's history). Plans and decisions are in `docs/rebuild/` (00 inventory, 01 decisions, 02 migration plan, 03 roadmap, 04 schema notes) — read them before making structural changes.

Stack: Hono 5 + `hono/jsx` (SSR) + htmx 4.0.2, plain CSS (no build step), Cloudflare D1 + Drizzle ORM, Wrangler. Better Auth (planned, P2).

## Commands

- `npm i` — install (versions are pinned exactly).
- `npm run db:migrate:local` — apply `migrations/` to the local D1 (`wrangler d1 migrations apply atodeyomu-local --local`).
- `npm run dev` — `wrangler dev --local` on http://localhost:8787.
- `npm run db:generate` — regenerate SQL in `migrations/` from `src/db/schema.ts` (drizzle-kit generate).
- `npm run db:tables:local` — list tables in the local D1.
- `npm run lint` / `npm run typecheck` — `tsc --noEmit`.

## Rules

- Local only for now: never run `wrangler deploy`, and never use `--remote` with D1 commands. Always pass `--local` explicitly.
- Schema changes: edit `src/db/schema.ts` → `npm run db:generate` → review the generated SQL → `npm run db:migrate:local`. Never edit or rename an already-applied migration; add a new one. Don't use `drizzle-kit migrate` / `push`.
- Secrets for local dev go in `.dev.vars` (gitignored). Never commit them.
- Bindings are accessed through `c.env` (`src/env.ts`); `process.env` is not available.
- JSX must live in `.tsx` files. `src/index.ts` is the Worker entry and re-exports the app from `src/app.tsx`.
- `public/` is served as Static Assets at the same paths as the old app (`/manifest.json`, `/sw.js`, icons, ...). Don't move those files.
- CSS: `public/styles/app.css`, theme via CSS variables, dark mode via `prefers-color-scheme`. Bump `CSS_VERSION` in `src/views/renderer.tsx` when the CSS changes.
- htmx is vendored as `public/vendor/htmx-4.0.2.min.js` (copied by `npm run vendor:htmx`). npm `latest` of htmx.org is 2.x — always install `htmx.org@4.0.2` explicitly. Follow the htmx 4 docs (not 2.x).
