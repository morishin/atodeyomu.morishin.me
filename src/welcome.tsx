// /welcome: choose the URL username after the first sign-in (old src/app/welcome on main).
// - Signed out -> 404.
// - Already registered, or has at least one page -> redirect to /{name}.
// - Name must match [a-zA-Z0-9_-]; any DB error (e.g. UNIQUE on name) -> "This name is already taken."
import { count, eq } from "drizzle-orm";
import { Hono } from "hono";
import type { Context } from "hono";

import { createDb } from "./auth";
import * as schema from "./db/schema";
import type { AppEnv } from "./env";

export const welcome = new Hono<AppEnv>();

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

const render = (c: Context<AppEnv>, currentName: string, errorMessage?: string) =>
  c.render(
    <section class="card">
      <h1>Welcome</h1>
      <p>Choose your username</p>
      <form method="post" action="/welcome" class="form-row">
        <input type="text" name="name" value={currentName} required aria-label="Username" class="input" />
        <button type="submit" class="button button-primary">
          Save Username
        </button>
      </form>
      {errorMessage ? (
        <p role="alert" class="error-text">
          {errorMessage}
        </p>
      ) : null}
    </section>,
    { title: "Welcome - ato de yomu", robots: "noindex, nofollow" },
  );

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
  if (name === "" || /[^a-zA-Z0-9_-]/.test(name)) {
    return render(c, name, "Invalid character in user name. Use [a-zA-Z0-9_-].");
  }
  try {
    await createDb(c.env.DB)
      .update(schema.user)
      .set({ name, registerCompleted: true })
      .where(eq(schema.user.id, user.id));
  } catch (error) {
    console.error(error);
    // TODO(P6): i18n (old app translated this message).
    return render(c, name, "This name is already taken.");
  }
  return c.redirect(`/${name}`, 302);
});
