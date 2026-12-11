// /{userName}: the unread / read list and its actions (old src/app/[userName] on main).
//
// Routes (HTML; the POST / partial routes are internal, not an external contract):
// - GET  /:userName                          list page (?read=1 = Read tab, ?newPageAdded=1 = toast).
//                                             Public users: anyone, signed in or not; private: owner only.
// - GET  /:userName/rss                      RSS of the unread list (?read=1: read list). Private -> 404.
// - GET  /:userName/pages/more?read=&cursor= next 20 items (htmx "Load More")
// - POST /:userName/pages                    add a page (form field `url`; old Server Action requestAddPage)
// - POST /:userName/pages/:pageId/read       mark read (read=1) / unread (read=0) (old requestReadPage)
// - POST /:userName/pages/:pageId/delete     delete (old requestDeletePage)
//
// htmx requests (HX-Request: true) get fragments; plain form posts (no JS) get a 303 back to the list.
// No client JS is written: htmx attributes, <hx-partial> and CSS only.
//
// Texts go through t() (src/i18n.ts) with the request's locale; <head> metadata is userPageMeta.
// TODO: "Add to your unread" for other users' pages, "Mark all as read", visibility, profile and
// API usage dialogs.
import { Hono } from "hono";
import type { Context } from "hono";
import { csrf } from "hono/csrf";

import { createDb } from "./auth";
import type { AppEnv } from "./env";
import { RSS_CONTENT_TYPE, buildRss, feedItems } from "./feeds";
import type { Locale } from "./i18n";
import { t } from "./i18n";
import {
  PAGE_SIZE,
  addPage,
  countPages,
  decodeCursor,
  deletePage,
  encodeCursor,
  findUserByName,
  listAllPages,
  listPagesAfter,
  setPageRead,
} from "./pages/repository";
import type { PageRow } from "./pages/repository";
import { INVALID_NAME_CHAR } from "./reserved-names";
import { userPageMeta } from "./views/meta";

export const userPage = new Hono<AppEnv>();

// Origin / Sec-Fetch-Site check for the form posts below (old Server Actions had their own origin check).
userPage.use("/:userName/pages/*", csrf());
userPage.use("/:userName/pages", csrf());

type Counts = { unread: number; read: number };
type Toast = { type: "success" | "error"; message: string };

// ---------- views ----------

const listHref = (userName: string, isRead: boolean) => (isRead ? `/${userName}?read=1` : `/${userName}`);

const hostOf = (url: string): string | null => {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
};

const faviconOf = (url: string): string | null => {
  try {
    return `${new URL(url).origin}/favicon.ico`;
  } catch {
    return null;
  }
};

const LinkIcon = () => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
  </svg>
);

// CSS url("...") value for an inline style (hono/jsx escapes the attribute itself).
const cssUrl = (url: string) => `url("${url.replace(/["\\\n\r]/g, (ch) => encodeURIComponent(ch))}")`;

// Thumbnail fallback without JS: "page image -> {origin}/favicon.ico -> placeholder" (old order).
// The images are CSS background layers over the placeholder: an image that fails to load is simply
// not painted (an <img> would show the browser's broken-image icon), so the next layer shows through.
const Thumbnail = ({ page }: { page: PageRow }) => {
  const favicon = faviconOf(page.url);
  const layers = [page.image ? `${cssUrl(page.image)} center / cover no-repeat` : null, favicon ? `${cssUrl(favicon)} center / 48px no-repeat` : null]
    .filter((v) => v !== null)
    .join(", ");
  return (
    <span class="thumb" aria-hidden="true">
      <span class="thumb-placeholder">
        <LinkIcon />
      </span>
      {layers ? <span class="thumb-image" style={`background: ${layers}`}></span> : null}
    </span>
  );
};

const PageItem = ({ page, userName, isMine, locale }: { page: PageRow; userName: string; isMine: boolean; locale: Locale }) => {
  const isRead = page.readAt !== null;
  const host = hostOf(page.url);
  const favicon = faviconOf(page.url);
  // Old UI showed the title as is (empty title -> empty heading). Fall back to the URL here.
  const label = page.title || page.url;
  const base = `/${userName}/pages/${page.id}`;
  return (
    <li class="page-item" id={`page-${page.id}`}>
      <a class="page-link" href={page.url}>
        <Thumbnail page={page} />
        <span class="page-text">
          <span class="page-title">{label}</span>
          {host ? (
            <span class="page-host">
              {favicon ? <span class="host-favicon" style={`background-image: ${cssUrl(favicon)}`}></span> : null}
              {host}
            </span>
          ) : null}
          {page.description ? <span class="page-description">{page.description}</span> : null}
        </span>
      </a>
      {isMine ? (
        <span class="page-actions">
          <form method="post" action={`${base}/read`} hx-post={`${base}/read`} hx-target="closest li" hx-swap="delete">
            <input type="hidden" name="read" value={isRead ? "0" : "1"} />
            <button type="submit" class="button button-subtle" title={t(isRead ? "Mark as unread" : "Mark as read", locale)}>
              {isRead ? "↩" : "✓"}
              <span class="label-wide"> {t(isRead ? "Mark as unread" : "Mark as read", locale)}</span>
            </button>
          </form>
          <form
            method="post"
            action={`${base}/delete`}
            hx-post={`${base}/delete`}
            hx-target="closest li"
            hx-swap="delete"
            hx-confirm={`${t("Are you sure to delete this page?", locale)}\n"${page.title}"`}
          >
            <button type="submit" class="button button-ghost" title="Delete" aria-label="Delete">
              ✕
            </button>
          </form>
        </span>
      ) : null}
    </li>
  );
};

const Tabs = ({ userName, isRead, counts, locale }: { userName: string; isRead: boolean; counts: Counts; locale: Locale }) => (
  <nav id="tabs" class="tabs" aria-label="Lists">
    <a href={listHref(userName, false)} class="tab" aria-current={isRead ? undefined : "page"}>
      {t("Unread", locale)} <span class="badge">{counts.unread}</span>
    </a>
    <a href={listHref(userName, true)} class="tab" aria-current={isRead ? "page" : undefined}>
      {t("Read", locale)} <span class="badge">{counts.read}</span>
    </a>
  </nav>
);

// Old empty messages: Unread tab -> "No pages have been added yet." when Read is also empty,
// otherwise "All done!". Read tab -> "No pages have been added yet."
const emptyMessage = (isRead: boolean, counts: Counts, locale: Locale) =>
  t(!isRead && counts.read > 0 ? "All done!" : "No pages have been added yet.", locale);

// Below the list: "Load More" when the last batch was exactly PAGE_SIZE (old condition), the empty
// message when the tab has nothing, otherwise nothing.
const ListFooter = ({
  userName,
  isRead,
  counts,
  last,
  lastBatchSize,
  locale,
}: {
  userName: string;
  isRead: boolean;
  counts: Counts;
  last: PageRow | undefined;
  lastBatchSize: number;
  locale: Locale;
}) => {
  const total = isRead ? counts.read : counts.unread;
  if (total === 0) return <p class="empty">{emptyMessage(isRead, counts, locale)}</p>;
  if (last && lastBatchSize === PAGE_SIZE) {
    const href = `/${userName}/pages/more?read=${isRead ? "1" : "0"}&cursor=${encodeURIComponent(encodeCursor(last))}`;
    return (
      <button type="button" class="button button-outline load-more" hx-get={href} hx-target="#page-list" hx-swap="beforeend">
        {t("Load More", locale)}
      </button>
    );
  }
  return null;
};

const ToastView = ({ toast }: { toast: Toast | null }) =>
  toast ? (
    <div class={`toast toast-${toast.type}`} role={toast.type === "error" ? "alert" : "status"}>
      {toast.message}
    </div>
  ) : null;

const AddForm = ({ userName, isRead, value, locale }: { userName: string; isRead: boolean; value?: string; locale: Locale }) => (
  <form
    class="add-form"
    method="post"
    action={`/${userName}/pages`}
    hx-post={`/${userName}/pages`}
    hx-target="#list-region"
    hx-swap="outerHTML"
    hx-disable="find input, find button"
  >
    <input type="hidden" name="tab" value={isRead ? "read" : "unread"} />
    <input type="url" name="url" placeholder="https://..." required value={value ?? ""} aria-label="URL" />
    <button type="submit" class="button button-primary">
      + <span class="label-wide">{t("Add to unread", locale)}</span>
      <span class="label-narrow">{t("Add", locale)}</span>
    </button>
  </form>
);

type RegionProps = {
  userName: string;
  isMine: boolean;
  isRead: boolean;
  counts: Counts;
  pages: PageRow[];
  formValue?: string;
  locale: Locale;
};

// The part re-rendered after adding a page: add form, tabs, list.
const ListRegion = ({ userName, isMine, isRead, counts, pages, formValue, locale }: RegionProps) => (
  <div id="list-region" class="list-region">
    {isMine ? <AddForm userName={userName} isRead={isRead} value={formValue} locale={locale} /> : null}
    <Tabs userName={userName} isRead={isRead} counts={counts} locale={locale} />
    <ul id="page-list" class="page-list">
      {pages.map((page) => (
        <PageItem page={page} userName={userName} isMine={isMine} locale={locale} />
      ))}
    </ul>
    <div id="list-footer">
      <ListFooter userName={userName} isRead={isRead} counts={counts} last={pages.at(-1)} lastBatchSize={pages.length} locale={locale} />
    </div>
  </div>
);

// <hx-partial> is htmx 4's multi-target response element (converted to <template hx type="partial">).
const Partial = ({ target, swap, children }: { target: string; swap: string; children?: unknown }) =>
  // hono/jsx accepts unknown lowercase tags as intrinsic elements.
  <hx-partial hx-target={target} hx-swap={swap}>
    {children}
  </hx-partial>;

// ---------- helpers ----------

const isHtmx = (c: Context<AppEnv>) => c.req.header("HX-Request") === "true";

// Resolve /:userName for the list: old order is invalid name -> 404, unknown user -> 404,
// unregistered session -> /welcome, private and not the owner -> 404.
const loadListOwner = async (c: Context<AppEnv>) => {
  const userName = c.req.param("userName") ?? "";
  if (INVALID_NAME_CHAR.test(userName)) return { kind: "notFound" } as const;
  const db = createDb(c.env.DB);
  const owner = await findUserByName(db, userName);
  if (!owner) return { kind: "notFound" } as const;
  const sessionUser = c.var.user;
  if (sessionUser && !sessionUser.registerCompleted) return { kind: "redirect", to: "/welcome" } as const;
  const isMine = sessionUser?.id === owner.id;
  if (owner.private && !isMine) return { kind: "notFound" } as const;
  return { kind: "ok", db, owner, isMine } as const;
};

// For the POST actions: the path user must be the signed-in user.
const loadSelf = async (c: Context<AppEnv>) => {
  const sessionUser = c.var.user;
  const userName = c.req.param("userName") ?? "";
  if (!sessionUser || sessionUser.name !== userName) return null;
  return { db: createDb(c.env.DB), user: sessionUser };
};

const renderRegion = async (
  c: Context<AppEnv>,
  props: Omit<RegionProps, "counts" | "pages" | "locale"> & { userId: string },
  toast: Toast | null,
) => {
  const db = createDb(c.env.DB);
  const [counts, pages] = await Promise.all([
    countPages(db, props.userId),
    listPagesAfter(db, { userId: props.userId, isRead: props.isRead, cursor: null, limit: PAGE_SIZE }),
  ]);
  return { counts, pages, toast };
};

// RSS URLs shown in the header (old RssDialog: the current origin + /{userName}/rss).
const RssMenu = ({ origin, userName, locale }: { origin: string; userName: string; locale: Locale }) => {
  const feed = `${origin}/${userName}/rss`;
  return (
    <details class="popover-menu">
      <summary class="button button-ghost" aria-label="RSS" title="RSS">
        RSS
      </summary>
      <div class="popover card">
        <p>{t("You can subscribe to the list as RSS feed.", locale)}</p>
        <label class="field">
          <span>{t("Unread", locale)}</span>
          <input class="input" type="text" readonly value={feed} />
        </label>
        <label class="field">
          <span>{t("Read", locale)}</span>
          <input class="input" type="text" readonly value={`${feed}?read=1`} />
        </label>
      </div>
    </details>
  );
};

const Avatar = ({ image, name }: { image: string | null; name: string }) =>
  image ? (
    <img class="avatar" src={image} alt="" width="40" height="40" />
  ) : (
    <span class="avatar avatar-fallback" aria-hidden="true">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );

type PageViewProps = RegionProps & { isPrivate: boolean; image: string | null; toast: Toast | null };

// Old Header: avatar + name (link to the list), visibility badge, RSS (public lists only), and a
// menu: signed in -> Home (on other users' pages) and Logout; signed out -> Home and Login.
const renderPage = (c: Context<AppEnv>, { userName, isMine, isPrivate, image, isRead, counts, pages, toast, formValue, locale }: PageViewProps) => {
  const signedIn = c.var.user !== null;
  return c.render(
    <section class="user-page">
      <header class="user-header">
        <a class="user-identity" href={`/${userName}`}>
          <Avatar image={image} name={userName} />
          <h1>{userName}</h1>
        </a>
        {isPrivate ? <span class="badge">{t("Private", locale)}</span> : null}
        {isPrivate ? null : <RssMenu origin={new URL(c.req.url).origin} userName={userName} locale={locale} />}
        <nav class="user-header-end">
          {signedIn ? (
            <>
              {isMine ? null : (
                <a class="button button-ghost" href="/">
                  {t("Home", locale)}
                </a>
              )}
              <form method="post" action="/logout">
                <button type="submit" class="button button-ghost">
                  {t("Logout", locale)}
                </button>
              </form>
            </>
          ) : (
            <>
              <a class="button button-ghost" href="/">
                {t("Home", locale)}
              </a>
              <form method="post" action="/login">
                <button type="submit" class="button button-ghost">
                  {t("Login", locale)}
                </button>
              </form>
            </>
          )}
        </nav>
      </header>
      <ListRegion userName={userName} isMine={isMine} isRead={isRead} counts={counts} pages={pages} formValue={formValue} locale={locale} />
      <div id="toast" class="toast-area">
        <ToastView toast={toast} />
      </div>
    </section>,
    { meta: userPageMeta(locale, { userName, isRead, isPrivate, image }) },
  );
};

// ---------- routes ----------

userPage.get("/:userName", async (c) => {
  const loaded = await loadListOwner(c);
  if (loaded.kind === "notFound") return c.notFound();
  if (loaded.kind === "redirect") return c.redirect(loaded.to, 302);
  const { owner, isMine } = loaded;
  const locale = c.var.locale;
  // Old: the Read tab is selected only by read=1 exactly.
  const isRead = c.req.query("read") === "1";
  const { counts, pages } = await renderRegion(c, { userId: owner.id, userName: owner.name, isMine, isRead }, null);
  const toast: Toast | null =
    c.req.query("newPageAdded") === "1" ? { type: "success", message: t("Added to your unread", locale) } : null;
  return renderPage(c, {
    userName: owner.name,
    isMine,
    isPrivate: owner.private,
    image: owner.image,
    isRead,
    counts,
    pages,
    toast,
    locale,
  });
});

// RSS (old src/app/[userName]/rss/route.ts): no name-character check (old), unknown or private user
// -> 404, every page of the tab, feed title "{name}'s unreads | ato de yomu" (localized),
// site_url = request origin, feed_url = the full request URL.
userPage.get("/:userName/rss", async (c) => {
  const db = createDb(c.env.DB);
  const user = await findUserByName(db, c.req.param("userName"));
  if (!user || user.private) return c.notFound();
  const locale = c.var.locale;
  // Old: Boolean(Number(read)) -> "1", "2", "1e3" mean read; missing, "0", "abc" mean unread.
  const isRead = Boolean(Number(c.req.query("read") ?? null));
  const pages = await listAllPages(db, user.id, isRead);
  const title = `${t(isRead ? "{{username}}'s reads" : "{{username}}'s unreads", locale, { username: user.name })} | ${t("ato de yomu", locale)}`;
  const url = new URL(c.req.url);
  const xml = buildRss({ title, siteUrl: `${url.protocol}//${url.host}`, feedUrl: url.href }, feedItems(pages, isRead));
  return new Response(xml, { headers: { "Content-Type": RSS_CONTENT_TYPE } });
});

userPage.get("/:userName/pages/more", async (c) => {
  const loaded = await loadListOwner(c);
  if (loaded.kind === "notFound") return c.notFound();
  if (loaded.kind === "redirect") return c.redirect(loaded.to, 302);
  const { db, owner, isMine } = loaded;
  const locale = c.var.locale;
  const isRead = c.req.query("read") === "1";
  const cursor = decodeCursor(c.req.query("cursor"));
  if (!cursor) return c.text("Bad Request", 400);
  const [pages, counts] = await Promise.all([
    listPagesAfter(db, { userId: owner.id, isRead, cursor, limit: PAGE_SIZE }),
    countPages(db, owner.id),
  ]);
  return c.html(
    <>
      {pages.map((page) => (
        <PageItem page={page} userName={owner.name} isMine={isMine} locale={locale} />
      ))}
      <Partial target="#list-footer" swap="innerHTML">
        <ListFooter userName={owner.name} isRead={isRead} counts={counts} last={pages.at(-1)} lastBatchSize={pages.length} locale={locale} />
      </Partial>
    </>,
  );
});

// Add a page from the web form. Same input / validation / errors as the old Server Action:
// signed out, non-string url, or a page that cannot be fetched -> "Failed to add the page".
userPage.post("/:userName/pages", async (c) => {
  const form = await c.req.formData();
  const url = form.get("url");
  const isRead = form.get("tab") === "read";
  const userName = c.req.param("userName");
  const self = await loadSelf(c);
  const locale = c.var.locale;

  let toast: Toast;
  let formValue: string | undefined;
  if (!self || typeof url !== "string") {
    toast = { type: "error", message: t("Failed to add the page", locale) };
    formValue = typeof url === "string" ? url : undefined;
  } else {
    try {
      await addPage(self.db, self.user.id, url);
      toast = { type: "success", message: t("Added to your unread", locale) };
    } catch (error) {
      console.error(`Failed to fetch page info: ${url}`, error);
      toast = { type: "error", message: t("Failed to add the page", locale) };
      formValue = url;
    }
  }

  if (!self) {
    // Not the signed-in owner: nothing to re-render.
    if (!isHtmx(c)) return c.redirect(`/${userName}`, 303);
    c.header("HX-Reswap", "none");
    return c.html(
      <Partial target="#toast" swap="innerHTML">
        <ToastView toast={toast} />
      </Partial>,
    );
  }

  if (!isHtmx(c)) {
    if (toast.type === "success") return c.redirect(`/${self.user.name}?newPageAdded=1`, 303);
    const { counts, pages } = await renderRegion(c, { userId: self.user.id, userName: self.user.name, isMine: true, isRead }, toast);
    return renderPage(c, {
      userName: self.user.name,
      isMine: true,
      isPrivate: Boolean(self.user.private),
      image: self.user.image ?? null,
      isRead,
      counts,
      pages,
      toast,
      formValue,
      locale,
    });
  }

  const { counts, pages } = await renderRegion(c, { userId: self.user.id, userName: self.user.name, isMine: true, isRead }, toast);
  return c.html(
    <>
      <ListRegion userName={self.user.name} isMine isRead={isRead} counts={counts} pages={pages} formValue={formValue} locale={locale} />
      <Partial target="#toast" swap="innerHTML">
        <ToastView toast={toast} />
      </Partial>
    </>,
  );
});

// After a read toggle or a delete the item is removed from the current tab (hx-swap="delete").
// The response updates the tab counts, the footer when the tab became empty, and the toast.
const itemRemovedResponse = async (
  c: Context<AppEnv>,
  { userId, userName, isRead, toast }: { userId: string; userName: string; isRead: boolean; toast: Toast | null },
) => {
  const counts = await countPages(createDb(c.env.DB), userId);
  const locale = c.var.locale;
  const tabEmpty = (isRead ? counts.read : counts.unread) === 0;
  return c.html(
    <>
      <Partial target="#tabs" swap="outerHTML">
        <Tabs userName={userName} isRead={isRead} counts={counts} locale={locale} />
      </Partial>
      {tabEmpty ? (
        <Partial target="#list-footer" swap="innerHTML">
          <p class="empty">{emptyMessage(isRead, counts, locale)}</p>
        </Partial>
      ) : null}
      <Partial target="#toast" swap="innerHTML">
        <ToastView toast={toast} />
      </Partial>
    </>,
  );
};

userPage.post("/:userName/pages/:pageId/read", async (c) => {
  const self = await loadSelf(c);
  if (!self) return c.notFound();
  const form = await c.req.formData();
  // Old: Boolean(Number(read)).
  const read = Boolean(Number(form.get("read")));
  const page = await setPageRead(self.db, self.user.id, c.req.param("pageId"), read);
  // Old: findUniqueOrThrow -> an exception for an unknown id; here 404 (internal endpoint).
  if (!page) return c.notFound();
  // The item was on the other tab before the toggle.
  const fromReadTab = !read;
  if (!isHtmx(c)) return c.redirect(listHref(self.user.name, fromReadTab), 303);
  return itemRemovedResponse(c, {
    userId: self.user.id,
    userName: self.user.name,
    isRead: fromReadTab,
    toast: { type: "success", message: t(read ? "Marked as read" : "Marked as unread", c.var.locale) },
  });
});

userPage.post("/:userName/pages/:pageId/delete", async (c) => {
  const self = await loadSelf(c);
  if (!self) return c.notFound();
  const page = await deletePage(self.db, self.user.id, c.req.param("pageId"));
  if (!page) return c.notFound();
  const isRead = page.readAt !== null;
  if (!isHtmx(c)) return c.redirect(listHref(self.user.name, isRead), 303);
  // Old: no toast after a delete.
  return itemRemovedResponse(c, { userId: self.user.id, userName: self.user.name, isRead, toast: null });
});
