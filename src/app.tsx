import { Hono } from "hono";
import type { Context } from "hono";
import { csrf } from "hono/csrf";

import { account } from "./account";
import { api } from "./api";
import { createAuth, createDb } from "./auth";
import { devLogin } from "./dev-login";
import type { AppEnv } from "./env";
import { METADATA_ROUTE_CACHE_CONTROL, ROBOTS_TXT, buildSitemap, sitemapUsers } from "./feeds";
import { detectLocale } from "./i18n";
import { images } from "./images";
import { Landing, landingJsonLd } from "./landing";
import { mcp } from "./mcp/route";
import { wellKnown } from "./mcp/well-known";
import { oauth } from "./oauth";
import { userPage } from "./user-page";
import { enLandingMeta, layoutMeta, noindexMeta } from "./views/meta";
import { renderer } from "./views/renderer";
import { welcome } from "./welcome";

const app = new Hono<AppEnv>();

// Better Auth handler (sign-in/social, callback/google, get-session, sign-out, ...).
// Registered before the session middleware: it reads the session itself.
app.on(["GET", "POST"], "/api/auth/*", (c) => createAuth(c.env).handler(c.req.raw));

// MCP endpoint (Bearer token auth, src/mcp/). Before the session middleware: no Better Auth session lookup.
app.route("/", mcp);

// OAuth discovery documents (/.well-known/oauth-protected-resource, oauth-authorization-server/api/auth).
app.route("/", wellKnown);

// Every other route gets `auth`, `user` and `session` (null when signed out) on c.var.
app.use("*", async (c, next) => {
  const auth = createAuth(c.env);
  const data = await auth.api.getSession({ headers: c.req.raw.headers });
  c.set("auth", auth);
  c.set("user", data?.user ?? null);
  c.set("session", data?.session ?? null);
  // Same rules for signed-in and signed-out requests (old locale()): /en -> en, else Accept-Language.
  c.set("locale", detectLocale(new URL(c.req.url).pathname, c.req.header("accept-language")));
  await next();
});

app.use("*", renderer);

// Copy Set-Cookie headers from a Better Auth response onto a redirect.
const redirectWithCookies = (location: string, from: Response): Response => {
  const headers = new Headers({ Location: location });
  for (const cookie of from.headers.getSetCookie()) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 302, headers });
};

// Start Google sign-in from a plain HTML form (no client JS). Better Auth returns the Google
// authorization URL as JSON and sets the state cookie; turn that into a 302.
// Optional form fields:
// - oauth_query: the signed authorize query of an OAuth client waiting for this login (src/oauth.tsx);
//   Better Auth resumes that authorization request after the Google sign-in.
// - callbackURL: where to go afterwards. Only "/" (default) or a path under /api/auth/ (for example
//   /api/auth/oauth2/authorize?... to resume an authorization request); anything else is ignored so
//   this cannot be used as an open redirect.
const safeCallbackURL = (value: unknown): string => {
  if (typeof value !== "string" || !value.startsWith("/api/auth/")) return "/";
  // Reject backslashes, control characters and anything that would not stay on this origin.
  if (/[\\\u0000-\u001f]/.test(value)) return "/";
  return value;
};

app.post("/login", async (c) => {
  const form = await c.req.parseBody();
  const oauthQuery = typeof form.oauth_query === "string" && form.oauth_query !== "" ? form.oauth_query : undefined;
  const res = await c.var.auth.api.signInSocial({
    body: { provider: "google", callbackURL: safeCallbackURL(form.callbackURL), ...(oauthQuery ? { oauth_query: oauthQuery } : {}) },
    headers: c.req.raw.headers,
    asResponse: true,
  });
  if (!res.ok) return c.text("Failed to start sign-in", 500);
  const { url } = (await res.json()) as { url?: string };
  if (!url) return c.text("Failed to start sign-in", 500);
  return redirectWithCookies(url, res);
});

// Origin / Sec-Fetch-Site check, same as the list page's form posts (src/user-page.tsx).
app.use("/logout", csrf());
app.post("/logout", async (c) => {
  if (!c.var.session) return c.redirect("/", 302);
  const res = await c.var.auth.api.signOut({ headers: c.req.raw.headers, asResponse: true });
  return redirectWithCookies("/", res);
});

app.route("/welcome", welcome);
app.route("/oauth", oauth);
app.route("/dev", devLogin);
app.route("/api", api);
// Profile pictures from R2 (src/images.ts).
app.route("/images", images);

// Signed-in users go to their list (or /welcome until registered); others get the landing page.
const redirectSignedIn = (c: Context<AppEnv>) => {
  const user = c.var.user;
  if (!user) return null;
  // Old app: signed-in users with registerCompleted === false are always sent to /welcome.
  if (!user.registerCompleted) return c.redirect("/welcome", 302);
  return c.redirect(`/${user.name}`, 302);
};

app.get("/", (c) => {
  const redirect = redirectSignedIn(c);
  if (redirect) return redirect;
  const locale = c.var.locale;
  return c.render(<Landing locale={locale} />, { meta: layoutMeta(locale), jsonLd: landingJsonLd(locale) });
});

// English landing page (locale is always en on /en, see detectLocale).
app.get("/en", (c) => {
  const redirect = redirectSignedIn(c);
  if (redirect) return redirect;
  return c.render(<Landing locale="en" />, { meta: enLandingMeta(), jsonLd: landingJsonLd("en") });
});

// Deployed commit SHA as plain text (sorah/revision_plate convention).
app.get("/site/sha", (c) => {
  c.header("Cache-Control", "no-store");
  return c.text(c.env.GIT_SHA || "dev");
});

app.get("/robots.txt", () =>
  new Response(ROBOTS_TXT, {
    headers: { "Content-Type": "text/plain", "Cache-Control": METADATA_ROUTE_CACHE_CONTROL },
  }),
);

app.get("/sitemap.xml", async (c) => {
  const users = await sitemapUsers(createDb(c.env.DB));
  return new Response(buildSitemap(users), {
    headers: { "Content-Type": "application/xml", "Cache-Control": METADATA_ROUTE_CACHE_CONTROL },
  });
});

// HTML 404 page for everything outside /api (the API keeps Hono's plain-text 404, and the token API
// builds its own empty 404).
app.notFound((c) => {
  if (new URL(c.req.url).pathname.startsWith("/api/")) return c.text("404 Not Found", 404);
  c.status(404);
  return c.render(
    <section class="card">
      <h1>404 Not Found</h1>
      <p>This page could not be found.</p>
      <p>
        <a href="/">Back to the top page</a>
      </p>
    </section>,
    { meta: noindexMeta(c.var.locale, "404 Not Found") },
  );
});

// /{userName}/settings/* (src/account.tsx), then /{userName} and its actions. Last: `/:userName`
// would otherwise shadow the routes above.
app.route("/", account);
app.route("/", userPage);

export default app;
