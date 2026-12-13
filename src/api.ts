// JSON / form APIs under /api (except /api/auth/*, handled by Better Auth in app.tsx).
//
// - GET  /api/users/:userName/pages  list (old src/app/api/users/[userName]/pages/route.ts GET)
// - POST /api/pages                  PWA Web Share Target (old src/app/api/pages/route.ts)
// - POST /api/users/:userName/pages  token API (old src/app/api/users/[userName]/pages/route.ts POST)
//     Body `{ "url": string, "read"?: boolean }`. New optional `read`: true adds the page as already
//     read; missing / false = unread (as before). Any other type for `read` -> 400 with a `null` body.
// - POST /api/users/:userName/picture profile picture, raw body (old .../picture/route.ts POST)
import { eq } from "drizzle-orm";
import { Hono } from "hono";

import { createDb } from "./auth";
import * as schema from "./db/schema";
import type { AppEnv } from "./env";
import { MAX_IMAGE_BYTES, storeProfilePicture } from "./images";
import { PageInfoError } from "./pages/page-info";
import { addPage, findUserByName, listPages } from "./pages/repository";
import { setUserImage } from "./users";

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
// the old route (recorded against the old app in test/token-api):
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

  const read = (body as { read?: unknown }).read;
  if (read !== undefined && typeof read !== "boolean") return new Response(null, { status: 400 });

  let page;
  try {
    page = await addPage(db, user.id, url as string, { read: read === true });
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

// Profile picture upload with a raw request body (old src/app/api/users/[userName]/picture/route.ts).
// No caller was found in the old repository (the dialog used a Server Action, see src/account.tsx);
// kept with the same input and responses, stored in R2 instead of Vercel Blob:
// 1. No body -> 400 `null`. 2. Signed out -> 401 `null`. 3. Unknown user -> 404 `null`.
// 4. Another user's name -> 403 `null`. 5. Store, set User.image, 200 with the stored object's info
//    (the old response was Vercel Blob's put() result: url, downloadUrl, pathname, contentType,
//    contentDisposition).
// New checks (the old route had none): body over 5 MiB -> 413 `null`; not JPEG / PNG / GIF / WebP
// (by content) -> 415 `null`. The old `?filename=` query is accepted but only the detected type sets
// the extension. No csrf() (like the rest of /api, and the old route): hono's check would also refuse a
// request without Content-Type before the old "no body -> 400". The session cookie is SameSite=Lax,
// so a cross-site POST arrives signed out (401).
api.post("/users/:userName/picture", async (c) => {
  const nullJson = (status: 400 | 401 | 403 | 404 | 413 | 415) => c.json(null, status);
  if (c.req.raw.body === null) return nullJson(400);
  const sessionUser = c.var.user;
  if (!sessionUser) return nullJson(401);
  const db = createDb(c.env.DB);
  const user = await findUserByName(db, c.req.param("userName"));
  if (!user) return nullJson(404);
  if (user.id !== sessionUser.id) return nullJson(403);
  if (Number(c.req.header("content-length") ?? "0") > MAX_IMAGE_BYTES) return nullJson(413);

  const result = await storeProfilePicture(c.env, c.req.url, user.name, new Uint8Array(await c.req.arrayBuffer()));
  if (!result.ok) return nullJson(result.error === "tooLarge" ? 413 : result.error === "empty" ? 400 : 415);
  await setUserImage(db, user.id, result.url);
  return c.json(
    {
      url: result.url,
      downloadUrl: result.url,
      pathname: result.key,
      contentType: result.contentType,
      contentDisposition: `inline; filename="${result.key}"`,
    },
    200,
  );
});
