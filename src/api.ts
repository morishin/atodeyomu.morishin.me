// JSON / form APIs under /api (except /api/auth/*, handled by Better Auth in app.tsx).
//
// - GET  /api/users/:userName/pages  list (old src/app/api/users/[userName]/pages/route.ts GET)
// - POST /api/pages                  PWA Web Share Target (old src/app/api/pages/route.ts)
// - POST /api/users/:userName/pages  token API: P5 (use addPage() from ./pages/repository)
import { Hono } from "hono";

import { createDb } from "./auth";
import type { AppEnv } from "./env";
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
