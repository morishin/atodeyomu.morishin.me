// Bindings declared in wrangler.jsonc. Access them via `c.env` (process.env is not available on Workers).
export type Bindings = {
  DB: D1Database;
};

export type AppEnv = {
  Bindings: Bindings;
};
