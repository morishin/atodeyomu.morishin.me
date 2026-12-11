import { Hono } from "hono";

import { createAuth } from "./auth";
import { devLogin } from "./dev-login";
import type { AppEnv } from "./env";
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

app.get("/", (c) => {
  const user = c.var.user;
  // Old app: signed-in users with registerCompleted === false are always sent to /welcome.
  if (user && !user.registerCompleted) return c.redirect("/welcome", 302);
  // TODO(P3): signed-in users are redirected to /{name} once the list page exists.
  return c.render(
    <section class="card">
      <h1>ato de yomu</h1>
      {user ? (
        <>
          <p>
            Signed in as <strong>{user.name}</strong> ({user.email})
          </p>
          <form method="post" action="/logout">
            <button type="submit">Sign out</button>
          </form>
        </>
      ) : (
        <>
          <p>Save web pages to read later. (Rebuild in progress.)</p>
          <form method="post" action="/login">
            <button type="submit">Sign in with Google</button>
          </form>
        </>
      )}
    </section>,
    { title: "ato de yomu" },
  );
});

export default app;
