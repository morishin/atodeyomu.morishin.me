import { defineConfig } from "drizzle-kit";

// drizzle-kit is used only to GENERATE SQL from src/db/schema.ts.
// Migrations are applied with `wrangler d1 migrations apply <db> --local`
// (never `drizzle-kit migrate` / `push`), so no dbCredentials are configured.
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/db/schema.ts",
  out: "./migrations",
});
