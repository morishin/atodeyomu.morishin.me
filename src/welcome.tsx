// /welcome: choose the URL username after the first sign-in (old src/app/welcome on main).
// - Signed out -> 404.
// - Already registered, or has at least one page -> redirect to /{name}.
// - Name must match [a-zA-Z0-9_-] (old check, English-only message as in the old app), must not be
//   empty, and must not be a reserved name (src/reserved-names.ts, case-insensitive; new in the
//   rebuild). Any DB error (e.g. UNIQUE on name) -> "This name is already taken." (translated).
// - POST is CSRF-checked (Origin / Sec-Fetch-Site), like the list page's form posts.
import { count, eq } from "drizzle-orm";
import { Hono } from "hono";
import type { Context } from "hono";
import { csrf } from "hono/csrf";

import { createDb } from "./auth";
import * as schema from "./db/schema";
import type { AppEnv } from "./env";
import { t } from "./i18n";
import { INVALID_NAME_CHAR, isReservedName } from "./reserved-names";
import { noindexMeta } from "./views/meta";

export const welcome = new Hono<AppEnv>();

welcome.use("*", csrf());

const loadUser = async (c: Context<AppEnv>) => {
  const sessionUser = c.var.user;
  if (!sessionUser) return null;
  const db = createDb(c.env.DB);
  const [row] = await db
    .select({ id: schema.user.id, name: schema.user.name, registerCompleted: schema.user.registerCompleted })
    .from(schema.user)
    .where(eq(schema.user.id, sessionUser.id))
    .limit(1);
  if (!row) return null;
  const [pages] = await db.select({ n: count() }).from(schema.page).where(eq(schema.page.userId, row.id));
  return { ...row, pageCount: pages?.n ?? 0 };
};

const render = (c: Context<AppEnv>, currentName: string, errorMessage?: string) => {
  const locale = c.var.locale;
  const host = new URL(c.req.url).host;
  return c.render(
    <section class="card">
      <h1>{t("Welcome", locale)}</h1>
      <p>{t("Choose your username", locale)}</p>
      <form method="post" action="/welcome" class="form-row">
        <label class="name-field">
          <span class="name-prefix">{host}/</span>
          <input
            type="text"
            name="name"
            value={currentName}
            placeholder="your_name"
            required
            aria-label={t("Username", locale)}
            class="input"
          />
        </label>
        <button type="submit" class="button button-primary">
          {t("Get Started", locale)} →
        </button>
      </form>
      {errorMessage ? (
        <p role="alert" class="error-text">
          {errorMessage}
        </p>
      ) : null}
    </section>,
    // Old /welcome had only `robots: noindex, nofollow`: the title is the site's default title.
    { meta: noindexMeta(locale) },
  );
};

welcome.get("/", async (c) => {
  const user = await loadUser(c);
  if (!user) return c.notFound();
  // Old app: redirect to /{name}.
  if (user.pageCount > 0 || user.registerCompleted) return c.redirect(`/${user.name}`, 302);
  return render(c, user.name);
});

welcome.post("/", async (c) => {
  const user = await loadUser(c);
  if (!user) return c.notFound();
  const form = await c.req.formData();
  const name = form.get("name");
  if (typeof name !== "string") return c.text("Bad Request", 400);
  // Same character check as the old app. The old app also let the empty string through (the input
  // only had `required`); an empty name makes `/` redirect to itself forever, so reject it here too.
  if (name === "" || INVALID_NAME_CHAR.test(name)) {
    return render(c, name, "Invalid character in user name. Use [a-zA-Z0-9_-].");
  }
  // New: names that collide with routes / static files (the old app had no such check here).
  if (isReservedName(name)) {
    return render(c, name, t("This name is not available.", c.var.locale));
  }
  try {
    await createDb(c.env.DB)
      .update(schema.user)
      .set({ name, registerCompleted: true })
      .where(eq(schema.user.id, user.id));
  } catch (error) {
    console.error(error);
    return render(c, name, t("This name is already taken.", c.var.locale));
  }
  return c.redirect(`/${name}`, 302);
});
