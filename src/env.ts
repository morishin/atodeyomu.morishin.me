import type { Auth } from "./auth";
import type { Locale } from "./i18n";

// Bindings declared in wrangler.jsonc, plus secrets/vars from .dev.vars (local) or
// `wrangler secret` (later). Access them via `c.env` (process.env is not used).
export type Bindings = {
  DB: D1Database;
  BETTER_AUTH_SECRET: string;
  // Public origin of the app, e.g. http://localhost:3000. Better Auth builds the OAuth
  // callback URL from it ({BETTER_AUTH_URL}/api/auth/callback/google).
  BETTER_AUTH_URL: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  // Local development only: "1" enables /dev/login. Put it in .dev.vars, never in wrangler.jsonc.
  DEV_LOGIN?: string;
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
