// Local development only: sign in without Google.
//
// Enabled only when the DEV_LOGIN binding is exactly "1". Set it in .dev.vars (gitignored);
// never in wrangler.jsonc `vars`, so a deployed Worker has it undefined and every route here 404s.
//
// It creates (or reuses) a user through Better Auth's internal adapter, so the same
// databaseHooks run as on a real first sign-in (username from the email, token, registerCompleted=false),
// then creates a session and sets the session cookie the way Better Auth does
// (value `${token}.${base64(HMAC-SHA256(secret, token))}`, URI-encoded — better-call's signCookieValue).
import { Hono } from "hono";

import type { AppEnv } from "./env";
import { fetchPageInfo } from "./pages/page-info";
import { noindexMeta } from "./views/meta";

export const devLogin = new Hono<AppEnv>();

devLogin.use("*", async (c, next) => {
  const url = new URL(c.req.url);
  const isLocalHost = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (c.env.DEV_LOGIN !== "1" || !isLocalHost) return c.notFound();
  await next();
});

const sign = async (value: string, secret: string): Promise<string> => {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return encodeURIComponent(`${value}.${btoa(String.fromCharCode(...new Uint8Array(sig)))}`);
};

devLogin.get("/login", (c) =>
  c.render(
    <section class="card">
      <h1>Dev login</h1>
      <p>Local development only (DEV_LOGIN=1).</p>
      <form method="post" action="/dev/login" class="form-row">
        <input type="email" name="email" value="dev@example.test" required aria-label="Email" class="input" />
        <button type="submit" class="button button-primary">
          Sign in
        </button>
      </form>
    </section>,
    { meta: { ...noindexMeta(c.var.locale), title: "Dev login" } },
  ),
);

// PageInfo check for test/pageinfo/compare.mjs: GET /dev/page-info?url=... -> { ok, value }.
devLogin.get("/page-info", async (c) => {
  const url = c.req.query("url") ?? "";
  try {
    return c.json({ ok: true, value: await fetchPageInfo(url) });
  } catch (error) {
    return c.json({ ok: false, error: String(error) });
  }
});

devLogin.post("/login", async (c) => {
  const form = await c.req.formData();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  if (!email.includes("@")) return c.text("Bad Request", 400);

  const ctx = await c.var.auth.$context;
  const found = await ctx.internalAdapter.findUserByEmail(email);
  const user =
    found?.user ??
    (await ctx.internalAdapter.createUser({ email, name: email, emailVerified: true }, { method: "email" }));
  const session = await ctx.internalAdapter.createSession(user.id);

  const cookie = ctx.authCookies.sessionToken;
  const maxAge = ctx.sessionConfig.expiresIn;
  const parts = [
    `${cookie.name}=${await sign(session.token, ctx.secret)}`,
    "Path=/",
    `Max-Age=${maxAge}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (cookie.attributes.secure) parts.push("Secure");
  return new Response(null, { status: 302, headers: { Location: "/", "Set-Cookie": parts.join("; ") } });
});
