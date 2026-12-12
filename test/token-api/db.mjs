// Direct DB access for the token API contract test: seed the test users, clear their pages, and
// mark a page read (the token API itself cannot do that).
//
// - target "new": the local D1 of this worktree (`wrangler d1 execute atodeyomu-local --local`).
//   Never --remote.
// - target "old": the old Next.js app's local PostgreSQL (reference environment). OLD_PG_URL is a
//   libpq URL for psql, OLD_PG_SCHEMA the schema the old app uses (its DATABASE_URL `?schema=`).
//   Local databases only.
import { execFileSync } from "node:child_process";

export const users = {
  public: { id: "tokentest-user", name: "tokentest", email: "tokentest@example.test", token: "0123456789abcdef0123456789abcdef01234567", private: false },
  private: { id: "tokentest-private-user", name: "tokentestprivate", email: "tokentestprivate@example.test", token: "fedcba9876543210fedcba9876543210fedcba98", private: true },
};

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

const runNew = (sql) =>
  execFileSync("npx", ["wrangler", "d1", "execute", "atodeyomu-local", "--local", "--command", sql], {
    stdio: ["ignore", "pipe", "pipe"],
  });

const runOld = (sql) => {
  const url = process.env.OLD_PG_URL ?? "postgresql://dev@127.0.0.1:5432/dev";
  const schema = process.env.OLD_PG_SCHEMA ?? "public";
  execFileSync("psql", [url, "-v", "ON_ERROR_STOP=1", "-q", "-c", `SET search_path TO ${schema}; ${sql}`], {
    stdio: ["ignore", "pipe", "pipe"],
  });
};

export const createDbAdapter = (target) => {
  if (target === "new") {
    return {
      seed() {
        const ids = Object.values(users).map((u) => q(u.id)).join(", ");
        const rows = Object.values(users)
          .map((u) => `(${q(u.id)}, ${q(u.name)}, ${q(u.email)}, 1, ${u.private ? 1 : 0}, ${q(u.token)}, 1)`)
          .join(", ");
        runNew(
          `DELETE FROM page WHERE userId IN (${ids}); ` +
            `INSERT INTO user (id, name, email, emailVerified, private, personalAccessToken, registerCompleted) VALUES ${rows} ` +
            `ON CONFLICT(id) DO UPDATE SET name = excluded.name, private = excluded.private, personalAccessToken = excluded.personalAccessToken, registerCompleted = 1;`,
        );
      },
      markRead(userId, url) {
        runNew(`UPDATE page SET readAt = ${Date.now()} WHERE userId = ${q(userId)} AND url = ${q(url)};`);
      },
    };
  }
  if (target === "old") {
    return {
      seed() {
        const ids = Object.values(users).map((u) => q(u.id)).join(", ");
        const rows = Object.values(users)
          .map((u) => `(${q(u.id)}, ${q(u.name)}, ${q(u.email)}, ${u.private}, ${q(u.token)}, true, now())`)
          .join(", ");
        runOld(
          `DELETE FROM "Page" WHERE "userId" IN (${ids}); ` +
            `INSERT INTO "User" (id, name, email, private, "personalAccessToken", "registerCompleted", "updatedAt") VALUES ${rows} ` +
            `ON CONFLICT (id) DO UPDATE SET name = excluded.name, private = excluded.private, "personalAccessToken" = excluded."personalAccessToken", "registerCompleted" = true;`,
        );
      },
      markRead(userId, url) {
        runOld(`UPDATE "Page" SET "readAt" = now() WHERE "userId" = ${q(userId)} AND url = ${q(url)};`);
      },
    };
  }
  throw new Error(`Unknown target: ${target} (new | old)`);
};
