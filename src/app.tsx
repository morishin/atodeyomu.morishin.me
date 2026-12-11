import { Hono } from "hono";

import { api } from "./api";
import { createAuth } from "./auth";
import { devLogin } from "./dev-login";
import type { AppEnv } from "./env";
import { userPage } from "./user-page";
import { renderer } from "./views/renderer";
import { welcome } from "./welcome";

const app = new Hono<AppEnv>();

// Better Auth handler (sign-in/social, callback/google, get-session, sign-out, ...).
// Registered before the session middleware: it reads the session itself.
app.on(["GET", "POST"], "/api/auth/*", (c) => createAuth(c.env).handler(c.req.raw));

// Every other route gets `auth`, `user` and `session` (null when signed out) on c.var.
app.use("*", async (c, next) => {
  const auth = createAuth(c.env);
  const data = await auth.api.getSession({ headers: c.req.raw.headers });
  c.set("auth", auth);
  c.set("user", data?.user ?? null);
  c.set("session", data?.session ?? null);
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
app.post("/login", async (c) => {
  const res = await c.var.auth.api.signInSocial({
    body: { provider: "google", callbackURL: "/" },
    headers: c.req.raw.headers,
    asResponse: true,
  });
  if (!res.ok) return c.text("Failed to start sign-in", 500);
  const { url } = (await res.json()) as { url?: string };
  if (!url) return c.text("Failed to start sign-in", 500);
  return redirectWithCookies(url, res);
});

app.post("/logout", async (c) => {
  if (!c.var.session) return c.redirect("/", 302);
  const res = await c.var.auth.api.signOut({ headers: c.req.raw.headers, asResponse: true });
  return redirectWithCookies("/", res);
});

app.route("/welcome", welcome);
app.route("/dev", devLogin);
app.route("/api", api);

app.get("/", (c) => {
  const user = c.var.user;
  // Old app: signed-in users with registerCompleted === false are always sent to /welcome.
  if (user && !user.registerCompleted) return c.redirect("/welcome", 302);
  if (user) return c.redirect(`/${user.name}`, 302);
  // TODO(P6): landing page (LandingContent).
  return c.render(
    <section class="card">
      <h1>ato de yomu</h1>
      <p>Save web pages to read later. (Rebuild in progress.)</p>
      <form method="post" action="/login">
        <button type="submit" class="button button-primary">
          Sign in with Google
        </button>
      </form>
    </section>,
    { title: "ato de yomu" },
  );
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
    { title: "404 Not Found | ato de yomu", robots: "noindex, nofollow" },
  );
});

// /{userName} and its actions. Last: `/:userName` would otherwise shadow the routes above.
app.route("/", userPage);

export default app;
