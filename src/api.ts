// JSON / form APIs under /api (except /api/auth/*, handled by Better Auth in app.tsx).
//
// - GET  /api/users/:userName/pages  list (old src/app/api/users/[userName]/pages/route.ts GET)
// - POST /api/pages                  PWA Web Share Target (old src/app/api/pages/route.ts)
// - POST /api/users/:userName/pages  token API (old src/app/api/users/[userName]/pages/route.ts POST)
import { eq } from "drizzle-orm";
import { Hono } from "hono";

import { createDb } from "./auth";
import * as schema from "./db/schema";
import type { AppEnv } from "./env";
import { PageInfoError } from "./pages/page-info";
import { addPage, findUserByName, listPages } from "./pages/repository";

export const api = new Hono<AppEnv>();

api.get("/users/:userName/pages", async (c) => {
  const db = createDb(c.env.DB);
  const user = await findUserByName(db, c.req.param("userName"));
  // Old: notFound() for a missing user, and for a private user unless the session is that user.
  if (!user) return c.notFound();
  if (user.private && c.var.user?.id !== user.id) return c.notFound();

  // Same parsing as the old route (JS Number semantics):
  // - read: Boolean(Number(read)) -> only numeric non-zero values (e.g. "1") mean read.
  // - page: Math.max(1, Number(page)); missing -> 1; NaN -> start from the top.
  // - perPage: clamp(Number(perPage), 1, 100); missing -> Number(null) = 0 -> 1 item.
  const query = (name: string) => c.req.query(name) ?? null;
  const isRead = Boolean(Number(query("read")));
  const page = Math.max(1, Number(query("page")));
  const perPage = Math.min(100, Math.max(1, Number(query("perPage"))));
  const offset = Number.isNaN(page) ? 0 : (page - 1) * perPage;
  // Old: Prisma rejects a non-integer `take` / `skip` (perPage=abc -> NaN, page=1.5, Infinity) with a
  // validation error, i.e. a 500. Not verified against the running old app (U-xx / C-22, C-23).
  if (!Number.isInteger(perPage) || !Number.isInteger(offset)) return c.text("Internal Server Error", 500);

  const { pages, totalCount } = await listPages(db, { userId: user.id, isRead, limit: perPage, offset });
  const body = {
    pages: pages.map((p) => ({
      id: p.id,
      userId: p.userId,
      url: p.url,
      title: p.title,
      description: p.description,
      image: p.image ?? null,
      readAt: p.readAt?.toISOString() ?? null,
      createdAt: p.createdAt.toISOString(),
    })),
    totalCount,
  };
  return new Response(JSON.stringify(body, null, 2), { status: 200, headers: { "Content-Type": "application/json" } });
});

// PWA Web Share Target (manifest share_target: POST multipart, params title / text / url).
api.post("/pages", async (c) => {
  const sessionUser = c.var.user;
  if (!sessionUser) return new Response(null, { status: 401 });

  const form = await c.req.formData();
  const url = form.get("url") ?? form.get("text") ?? form.get("title");
  if (typeof url !== "string") return new Response("Invalid input", { status: 400 });

  try {
    await addPage(createDb(c.env.DB), sessionUser.id, url);
  } catch (error) {
    console.error(`Failed to fetch page info: ${url}`, error);
    return new Response(`Failed to load page: ${url}`, { status: 400 });
  }
  // Old: Next.js redirect() (307 in a route handler; not verified, U-20). 303 so that the browser
  // follows with GET: a 307 would re-POST the form to /{name}, which has no POST handler here.
  return c.redirect(`/${sessionUser.name}?newPageAdded=1`, 303);
});

// Token API for external clients (iOS Shortcuts, Alfred, Chrome extension, cURL). Same contract as
// the old route (docs/rebuild/00-inventory.md ch. 5; recorded against the old app in test/token-api):
// 1. User by exact name; missing -> 404 with an empty body and no Content-Type (old: notFound()
//    thrown from a route handler).
// 2. Token: the first "Bearer " substring is removed, the rest is compared as a plain string. So the
//    bare token also passes, "bearer <token>" does not, and a missing header fails. Mismatch -> 401,
//    empty body. `private` is not checked.
// 3. Body parsed as JSON whatever the Content-Type. Invalid / empty JSON -> 500 with an empty body
//    (old: uncaught exception outside the try).
// 4. `body.url` is read inside the try (old), so a JSON `null` body, a missing or non-string `url`,
//    and any fetch failure give 500 "Failed to fetch the page". The page's HTTP status is not checked.
// 5. Upsert on (userId, final URL) -> 201 with the row as 2-space indented JSON, re-adds included.
api.post("/users/:userName/pages", async (c) => {
  const db = createDb(c.env.DB);
  const user = await findUserByName(db, c.req.param("userName"));
  if (!user) return new Response(null, { status: 404 });

  const [owner] = await db
    .select({ personalAccessToken: schema.user.personalAccessToken })
    .from(schema.user)
    .where(eq(schema.user.id, user.id))
    .limit(1);
  const token = c.req.header("authorization")?.replace("Bearer ", "");
  if (!owner || token !== owner.personalAccessToken) return new Response(null, { status: 401 });

  let body: unknown;
  try {
    body = JSON.parse(await c.req.text());
  } catch {
    return new Response(null, { status: 500 });
  }

  const fetchFailed = (error: unknown) => {
    console.error("Failed to fetch the page", error);
    return new Response("Failed to fetch the page", { status: 500 });
  };
  let url: unknown;
  try {
    // Like the old `PageInfo.fetch(body.url)`: no type check. A `null` body throws here.
    url = (body as { url?: unknown }).url;
  } catch (error) {
    return fetchFailed(error);
  }

  let page;
  try {
    page = await addPage(db, user.id, url as string);
  } catch (error) {
    if (error instanceof PageInfoError) return fetchFailed(error);
    // Old: an upsert error (e.g. a non-string `url` that fetch accepted) was uncaught -> empty 500.
    console.error("Failed to add the page", error);
    return new Response(null, { status: 500 });
  }

  return new Response(JSON.stringify({ ...page, createdAt: page.createdAt.toISOString() }, null, 2), {
    status: 201,
    headers: { "Content-Type": "application/json" },
  });
});
