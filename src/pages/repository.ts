// Page queries shared by the HTML pages, the JSON list API and the add paths (web form, Share Target,
// and the token API in P5).
import { and, count, desc, eq, isNotNull, isNull, lt, or } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import { createDb } from "../auth";
import * as schema from "../db/schema";
import { fetchPageInfo } from "./page-info";

export type Db = ReturnType<typeof createDb>;
export type PageRow = typeof schema.page.$inferSelect;

// Page size of the list screen (old apiUserPageDefaultPerPage).
export const PAGE_SIZE = 20;

// Opaque id like the old Prisma cuid(): "c" + 24 lowercase base36 characters.
export const createPageId = (): string => {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return "c" + Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
};

const readCondition = (isRead: boolean) => (isRead ? isNotNull(schema.page.readAt) : isNull(schema.page.readAt));

// Old order: readAt desc, createdAt desc. `id desc` only breaks exact ties (the old order of ties was
// unspecified) so that keyset paging on the list screen is stable.
const listOrder = [desc(schema.page.readAt), desc(schema.page.createdAt), desc(schema.page.id)];

// Offset paging (JSON API, same as the old fetchPages): items + total count in one D1 batch.
export const listPages = async (
  db: Db,
  { userId, isRead, limit, offset }: { userId: string; isRead: boolean; limit: number; offset: number },
): Promise<{ pages: PageRow[]; totalCount: number }> => {
  const where = and(eq(schema.page.userId, userId), readCondition(isRead));
  const [pages, [total]] = await db.batch([
    db.select().from(schema.page).where(where).orderBy(...listOrder).limit(limit).offset(offset),
    db.select({ n: count() }).from(schema.page).where(where),
  ]);
  return { pages, totalCount: total?.n ?? 0 };
};

// Keyset cursor for "Load More" on the list screen: the last shown row's sort key.
// Unlike offset paging it does not skip rows when items above were marked read or deleted
// (the old client re-fetched every loaded page after each action instead).
export type Cursor = { readAt: number | null; createdAt: number; id: string };

export const encodeCursor = (row: PageRow): string =>
  [row.readAt?.getTime() ?? "", row.createdAt.getTime(), row.id].join("_");

export const decodeCursor = (value: string | undefined): Cursor | null => {
  const m = value?.match(/^(\d*)_(\d+)_([A-Za-z0-9_-]+)$/);
  if (!m) return null;
  return { readAt: m[1] ? Number(m[1]) : null, createdAt: Number(m[2]), id: m[3]! };
};

const afterCursor = (cursor: Cursor): SQL => {
  const p = schema.page;
  const createdAt = new Date(cursor.createdAt);
  const afterCreated = or(lt(p.createdAt, createdAt), and(eq(p.createdAt, createdAt), lt(p.id, cursor.id)))!;
  if (cursor.readAt === null) return afterCreated;
  const readAt = new Date(cursor.readAt);
  return or(lt(p.readAt, readAt), and(eq(p.readAt, readAt), afterCreated))!;
};

export const listPagesAfter = async (
  db: Db,
  { userId, isRead, cursor, limit }: { userId: string; isRead: boolean; cursor: Cursor | null; limit: number },
): Promise<PageRow[]> => {
  const conditions = [eq(schema.page.userId, userId), readCondition(isRead)];
  if (cursor) conditions.push(afterCursor(cursor));
  return db
    .select()
    .from(schema.page)
    .where(and(...conditions))
    .orderBy(...listOrder)
    .limit(limit);
};

// Every page of one tab, in list order (RSS: no paging, no limit, like the old feed).
export const listAllPages = (db: Db, userId: string, isRead: boolean): Promise<PageRow[]> =>
  db
    .select()
    .from(schema.page)
    .where(and(eq(schema.page.userId, userId), readCondition(isRead)))
    .orderBy(...listOrder);

export const countPages = async (db: Db, userId: string): Promise<{ unread: number; read: number }> => {
  const [unread, read] = await db.batch([
    db.select({ n: count() }).from(schema.page).where(and(eq(schema.page.userId, userId), readCondition(false))),
    db.select({ n: count() }).from(schema.page).where(and(eq(schema.page.userId, userId), readCondition(true))),
  ]);
  return { unread: unread[0]?.n ?? 0, read: read[0]?.n ?? 0 };
};

// The fields the token API returns (old Prisma `select` in POST /api/users/:userName/pages).
export type AddedPage = Pick<PageRow, "id" | "url" | "title" | "description" | "image" | "createdAt">;

// Shared add path (web form, POST /api/pages, and POST /api/users/:userName/pages in P5):
// fetch the page info, then upsert on (userId, final URL). On conflict: title / description / image
// / favicon are overwritten, createdAt = now, readAt = null (a read page goes back to the top of Unread).
// Throws PageInfoError when the page cannot be fetched; callers map it to their own response.
// With options.read = true the page is added as already read (readAt = now) instead of unread.
export const addPage = async (
  db: Db,
  userId: string,
  inputUrl: string,
  options?: { read?: boolean },
): Promise<AddedPage> => {
  const info = await fetchPageInfo(inputUrl);
  const now = new Date();
  const readAt = options?.read === true ? now : null;
  const values = {
    title: info.title ?? "",
    description: info.description ?? "",
    image: info.image,
    favicon: info.favicon,
  };
  const [row] = await db
    .insert(schema.page)
    .values({ id: createPageId(), userId, url: info.url, ...values, readAt, createdAt: now })
    .onConflictDoUpdate({
      target: [schema.page.userId, schema.page.url],
      set: { ...values, createdAt: now, readAt },
    })
    .returning({
      id: schema.page.id,
      url: schema.page.url,
      title: schema.page.title,
      description: schema.page.description,
      image: schema.page.image,
      createdAt: schema.page.createdAt,
    });
  if (!row) throw new Error("Upsert returned no row");
  return row;
};

// Mark one of the user's own pages read (readAt = now) or unread (null). Returns the updated row,
// or null when the page does not exist or belongs to someone else.
export const setPageRead = async (db: Db, userId: string, pageId: string, read: boolean): Promise<PageRow | null> => {
  const [row] = await db
    .update(schema.page)
    .set({ readAt: read ? new Date() : null })
    .where(and(eq(schema.page.id, pageId), eq(schema.page.userId, userId)))
    .returning();
  return row ?? null;
};

// Delete one of the user's own pages. Returns the deleted row, or null when not found / not owned.
export const deletePage = async (db: Db, userId: string, pageId: string): Promise<PageRow | null> => {
  const [row] = await db
    .delete(schema.page)
    .where(and(eq(schema.page.id, pageId), eq(schema.page.userId, userId)))
    .returning();
  return row ?? null;
};

// "Add to your unread" on someone else's list (old requestAddToMyUnread). Like the old action there is
// no check on whose page it is (decision 12: a private user's page can be copied by id). Upsert on
// (userId, url): a new row copies title / description / image / favicon; an existing row only gets
// createdAt = now and readAt = null (title etc. are kept). Returns false when the page id is unknown.
export const copyPageToUser = async (db: Db, userId: string, pageId: string): Promise<boolean> => {
  const [source] = await db.select().from(schema.page).where(eq(schema.page.id, pageId)).limit(1);
  if (!source) return false;
  const now = new Date();
  await db
    .insert(schema.page)
    .values({
      id: createPageId(),
      userId,
      url: source.url,
      title: source.title,
      description: source.description,
      image: source.image,
      favicon: source.favicon,
      readAt: null,
      createdAt: now,
    })
    .onConflictDoUpdate({
      target: [schema.page.userId, schema.page.url],
      set: { createdAt: now, readAt: null },
    });
  return true;
};

// "Mark all as read" (old requestMarkAllAsRead): every unread page of the user gets readAt = now.
export const markAllPagesRead = async (db: Db, userId: string): Promise<void> => {
  await db
    .update(schema.page)
    .set({ readAt: new Date() })
    .where(and(eq(schema.page.userId, userId), isNull(schema.page.readAt)));
};

export const findUserByName = async (db: Db, name: string) => {
  const [row] = await db
    .select({ id: schema.user.id, name: schema.user.name, image: schema.user.image, private: schema.user.private })
    .from(schema.user)
    .where(eq(schema.user.name, name))
    .limit(1);
  return row ?? null;
};
