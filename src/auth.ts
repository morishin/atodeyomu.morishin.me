// Better Auth (Google only) on D1 via the Drizzle adapter.
//
// The auth instance is created per request because the D1 binding and secrets come from `env`
// (Workers bindings are only available inside a request). It is cheap to create.
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import * as schema from "./db/schema";
import type { Bindings } from "./env";
import { isReservedName } from "./reserved-names";

// 40-char hex, same as the old `randomBytes(20).toString("hex")`.
export const generatePersonalAccessToken = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

// The old app used cuid2 `init({ length: 6 })()`: a lowercase letter followed by lowercase
// alphanumerics. Reproduce the same shape without the dependency.
const shortId = (): string => {
  const letters = "abcdefghijklmnopqrstuvwxyz";
  const alnum = letters + "0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b, i) => (i === 0 ? letters[b % letters.length] : alnum[b % alnum.length])).join("");
};

// Old behavior: email local part; if taken or forbidden, append `-{6 chars}`.
// The old forbidden list was ["welcome"]; here it is the whole reserved list (src/reserved-names.ts,
// case-insensitive), so a first sign-in as e.g. api@... does not get /api as its page.
// (Like the old app, no character validation here: names with "." etc. can be created. Decision 12.)
export const generateUniqueName = async (db: ReturnType<typeof createDb>, email: string): Promise<string> => {
  const base = email.split("@")[0] ?? "";
  if (base !== "" && !isReservedName(base)) {
    const same = await db.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.name, base)).limit(1);
    if (same.length === 0) return base;
  }
  return `${base}-${shortId()}`;
};

export const createDb = (d1: D1Database) => drizzle(d1, { schema });

export const createAuth = (env: Bindings) => {
  const db = createDb(env.DB);
  return betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    // basePath defaults to /api/auth (callback: /api/auth/callback/google).
    database: drizzleAdapter(db, { provider: "sqlite", schema }),
    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        // Keep `name` (the URL username chosen on /welcome) and `image` as stored; don't copy the
        // Google profile over them on every sign-in. (Better Auth default, made explicit.)
        overrideUserInfoOnSignIn: false,
      },
    },
    user: {
      additionalFields: {
        private: { type: "boolean", required: false, defaultValue: false, input: false },
        // Returned only from the DB (not in session responses such as /api/auth/get-session),
        // so the token is not sent to the browser as JSON. Pages that show it read it from the DB.
        personalAccessToken: {
          type: "string",
          required: false,
          input: false,
          returned: false,
          defaultValue: () => generatePersonalAccessToken(),
        },
        registerCompleted: { type: "boolean", required: false, defaultValue: false, input: false },
      },
    },
    databaseHooks: {
      user: {
        create: {
          // First sign-in (old `profile()` callback): derive the URL username from the email and
          // issue a personal access token. registerCompleted stays false -> /welcome.
          before: async (user) => ({
            data: {
              ...user,
              name: await generateUniqueName(db, user.email),
              personalAccessToken: generatePersonalAccessToken(),
              private: false,
              registerCompleted: false,
            },
          }),
        },
      },
    },
    advanced: {
      // Cookie names: `atodeyomu.session_token` etc. Better Auth adds the `__Secure-` prefix and
      // the Secure attribute automatically when baseURL is https (production); none on http://localhost.
      cookiePrefix: "atodeyomu",
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
    },
  });
};

export type Auth = ReturnType<typeof createAuth>;
