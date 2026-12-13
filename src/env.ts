import type { Auth } from "./auth";
import type { Locale } from "./i18n";

// Bindings declared in wrangler.jsonc, plus secrets/vars from .dev.vars (local) or
// `wrangler secret` (later). Access them via `c.env` (process.env is not used).
export type Bindings = {
  DB: D1Database;
  // Profile pictures (src/images.ts). Locally the wrangler dev --local R2 (atodeyomu-rebuild-local-images).
  IMAGES: R2Bucket;
  // Optional public base URL of the pictures, e.g. an R2 custom domain (https://img.example.com).
  // Unset: {request origin}/images, served by the Worker (GET /images/:key).
  IMAGES_PUBLIC_BASE_URL?: string;
  // Optional Cloudflare Web Analytics site token (decision 9). Unset: no beacon script is added.
  // The token is public (it is in every page); set it as a `vars` entry when deploying.
  CF_WEB_ANALYTICS_TOKEN?: string;
  BETTER_AUTH_SECRET: string;
  // Public origin of the app, e.g. http://localhost:3000. Better Auth builds the OAuth
  // callback URL from it ({BETTER_AUTH_URL}/api/auth/callback/google).
  BETTER_AUTH_URL: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  // Local development only: "1" enables /dev/login. Put it in .dev.vars, never in wrangler.jsonc.
  DEV_LOGIN?: string;
  // Deployed git commit SHA, passed at deploy time with `--var GIT_SHA:$WORKERS_CI_COMMIT_SHA`.
  // Served by GET /site/sha (revision_plate convention). Unset locally: "dev".
  GIT_SHA?: string;
};

export type SessionData = NonNullable<Awaited<ReturnType<Auth["api"]["getSession"]>>>;

export type Variables = {
  auth: Auth;
  user: SessionData["user"] | null;
  session: SessionData["session"] | null;
  // Display language for this request (src/i18n.ts detectLocale).
  locale: Locale;
};

export type AppEnv = {
  Bindings: Bindings;
  Variables: Variables;
};
