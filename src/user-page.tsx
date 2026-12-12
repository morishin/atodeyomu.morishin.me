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
// - POST /:userName/pages/:pageId/copy       add someone else's page to the signed-in user's unread
//                                             (old requestAddToMyUnread)
// - POST /:userName/pages/read-all           mark all of the user's unread pages read (old requestMarkAllAsRead)
// Settings dialogs (visibility, profile, API usage) and their routes: src/account.tsx.
//
// htmx requests (HX-Request: true) get fragments; plain form posts (no JS) get a 303 back to the list.
// No client JS is written: htmx attributes, <hx-partial> and CSS only.
//
// Texts go through t() (src/i18n.ts) with the request's locale; <head> metadata is userPageMeta.
import { Hono } from "hono";
import type { Context } from "hono";
import { csrf } from "hono/csrf";

import { ApiUsageDialog, ProfileDialog, VisibilityControl } from "./account";
import { createDb } from "./auth";
import type { AppEnv } from "./env";
import { RSS_CONTENT_TYPE, buildRss, feedItems } from "./feeds";
import type { Locale } from "./i18n";
import { formatDate, t } from "./i18n";
import {
  PAGE_SIZE,
  addPage,
  copyPageToUser,
  countPages,
  decodeCursor,
  deletePage,
  encodeCursor,
  findUserByName,
  listAllPages,
  listPagesAfter,
  markAllPagesRead,
  setPageRead,
} from "./pages/repository";
import type { PageRow } from "./pages/repository";
import { INVALID_NAME_CHAR } from "./reserved-names";
import { findPersonalAccessToken } from "./users";
import { userPageMeta } from "./views/meta";
import {
  CheckCheckIcon,
  CheckIcon,
  ChevronsLeftRightEllipsisIcon,
  EllipsisIcon,
  GlobeIcon,
  HomeIcon,
  LinkIcon,
  LogInIcon,
  LogOutIcon,
  PlusIcon,
  RssIcon,
  SettingsIcon,
  UndoIcon,
  XIcon,
} from "./views/icons";
import { CopyButton, Dialog, Partial, ToastView, isHtmx, toastOnly } from "./views/ui";
import type { Toast } from "./views/ui";

export const userPage = new Hono<AppEnv>();

// Origin / Sec-Fetch-Site check for the form posts below (old Server Actions had their own origin check).
userPage.use("/:userName/pages/*", csrf());
userPage.use("/:userName/pages", csrf());

type Counts = { unread: number; read: number };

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

// canCopy: signed in and not the owner -> "Add to your unread" (old PageListItem: isLoggedin && !isMyPage).
const PageItem = ({
  page,
  userName,
  isMine,
  canCopy,
  locale,
}: {
  page: PageRow;
  userName: string;
  isMine: boolean;
  canCopy: boolean;
  locale: Locale;
}) => {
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
              {/* A favicon that fails to load is removed (old: display none), so the host sits flush left. */}
              {favicon ? <img class="host-favicon" src={favicon} alt="" width="16" height="16" loading="lazy" onerror="this.remove()" /> : null}
              {host}
            </span>
          ) : null}
          <span class="page-dates">
            <span>{t("Added {{date}}", locale, { date: formatDate(page.createdAt, locale) })}</span>
            {page.readAt ? <span>{t("Read {{date}}", locale, { date: formatDate(page.readAt, locale) })}</span> : null}
          </span>
          {page.description ? <span class="page-description">{page.description}</span> : null}
        </span>
      </a>
      {isMine ? (
        <span class="page-actions">
          <form method="post" action={`${base}/read`} hx-post={`${base}/read`} hx-target="closest li" hx-swap="delete">
            <input type="hidden" name="read" value={isRead ? "0" : "1"} />
            <button type="submit" class="button button-subtle button-xs" title={t(isRead ? "Mark as unread" : "Mark as read", locale)}>
              {isRead ? <UndoIcon /> : <CheckIcon class="icon-success" />}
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
            <button type="submit" class="button button-ghost button-xs" title="Delete" aria-label="Delete">
              <XIcon />
            </button>
          </form>
        </span>
      ) : canCopy ? (
        <span class="page-actions">
          <form method="post" action={`${base}/copy`} hx-post={`${base}/copy`} hx-disable="find button">
            <button type="submit" class="button button-subtle button-xs" title={t("Add to your unread", locale)}>
              <PlusIcon />
              <span class="label-wide"> {t("Add to your unread", locale)}</span>
              <span class="label-narrow"> {t("Add", locale)}</span>
            </button>
          </form>
        </span>
      ) : null}
    </li>
  );
};

// "Mark all as read" sits at the end of the tab bar (old: owner, Unread tab, unread list not empty).
const Tabs = ({
  userName,
  isMine,
  isRead,
  counts,
  locale,
}: {
  userName: string;
  isMine: boolean;
  isRead: boolean;
  counts: Counts;
  locale: Locale;
}) => (
  <nav id="tabs" class="tabs" aria-label="Lists">
    <a
      href={listHref(userName, false)}
      class="tab"
      aria-current={isRead ? undefined : "page"}
      hx-get={listHref(userName, false)}
      hx-target="#list-region"
      hx-swap="outerHTML"
      hx-push-url="true"
    >
      {t("Unread", locale)} <span class="badge">{counts.unread}</span>
    </a>
    <a
      href={listHref(userName, true)}
      class="tab"
      aria-current={isRead ? "page" : undefined}
      hx-get={listHref(userName, true)}
      hx-target="#list-region"
      hx-swap="outerHTML"
      hx-push-url="true"
    >
      {t("Read", locale)} <span class="badge">{counts.read}</span>
    </a>
    {isMine && !isRead && counts.unread > 0 ? (
      <form
        class="tabs-end"
        method="post"
        action={`/${userName}/pages/read-all`}
        hx-post={`/${userName}/pages/read-all`}
        hx-target="#list-region"
        hx-swap="outerHTML"
        hx-confirm={t("Are you sure you want to mark all as read?", locale)}
      >
        <button type="submit" class="button button-subtle button-xs">
          <CheckCheckIcon class="icon-success" />
          {t("Mark all as read", locale)}
        </button>
      </form>
    ) : null}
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
    <button type="submit" class="button button-primary button-md">
      <PlusIcon />
      <span class="label-wide">{t("Add to unread", locale)}</span>
      <span class="label-narrow">{t("Add", locale)}</span>
    </button>
  </form>
);

type RegionProps = {
  userName: string;
  isMine: boolean;
  canCopy: boolean;
  isRead: boolean;
  counts: Counts;
  pages: PageRow[];
  formValue?: string;
  locale: Locale;
};

// The part re-rendered after adding a page: add form, tabs, list.
const ListRegion = ({ userName, isMine, canCopy, isRead, counts, pages, formValue, locale }: RegionProps) => (
  <div id="list-region" class="list-region">
    {isMine ? <AddForm userName={userName} isRead={isRead} value={formValue} locale={locale} /> : null}
    <Tabs userName={userName} isMine={isMine} isRead={isRead} counts={counts} locale={locale} />
    <ul id="page-list" class="page-list">
      {pages.map((page) => (
        <PageItem page={page} userName={userName} isMine={isMine} canCopy={canCopy} locale={locale} />
      ))}
    </ul>
    <div id="list-footer">
      <ListFooter userName={userName} isRead={isRead} counts={counts} last={pages.at(-1)} lastBatchSize={pages.length} locale={locale} />
    </div>
  </div>
);

// ---------- helpers ----------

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
  props: Omit<RegionProps, "counts" | "pages" | "locale" | "canCopy"> & { userId: string },
  toast: Toast | null,
) => {
  const db = createDb(c.env.DB);
  const [counts, pages] = await Promise.all([
    countPages(db, props.userId),
    listPagesAfter(db, { userId: props.userId, isRead: props.isRead, cursor: null, limit: PAGE_SIZE }),
  ]);
  return { counts, pages, toast };
};

// RSS (old RssDialog): an icon button in the header (public lists only) opens a modal dialog with the
// unread and read feed URLs, each with a copy button. The URLs use the current origin (old: location).
const FeedField = ({ id, label, value, locale }: { id: string; label: string; value: string; locale: Locale }) => (
  <div class="copy-field">
    <label class="dialog-label" for={id}>
      {label}
    </label>
    <span class="token-row">
      <input id={id} class="input code-input" type="text" readonly value={value} />
      <CopyButton target={id} label={t("Copy", locale)} />
    </span>
  </div>
);

const RssDialog = ({ origin, userName, locale }: { origin: string; userName: string; locale: Locale }) => {
  const feed = `${origin}/${userName}/rss`;
  return (
    <Dialog id="rss-dialog" title="RSS" description={t("You can subscribe to the list as RSS feed.", locale)}>
      <div class="dialog-section">
        <FeedField id="rss-unread" label={t("Unread", locale)} value={feed} locale={locale} />
        <FeedField id="rss-read" label={t("Read", locale)} value={`${feed}?read=1`} locale={locale} />
      </div>
    </Dialog>
  );
};

// selfAvatar: the signed-in user's own avatar, updated in place after a picture upload (src/account.tsx).
const Avatar = ({ image, name, selfAvatar }: { image: string | null; name: string; selfAvatar?: boolean }) =>
  image ? (
    <img class={selfAvatar ? "avatar self-avatar" : "avatar"} src={image} alt="" width="40" height="40" />
  ) : (
    <span class={selfAvatar ? "avatar avatar-fallback self-avatar" : "avatar avatar-fallback"} aria-hidden="true">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );

type PageViewProps = Omit<RegionProps, "canCopy"> & { isPrivate: boolean; image: string | null; toast: Toast | null };

// Old Header: avatar + name (link to the list), visibility badge (owner: opens "Change visibility"),
// RSS (public lists only), and a "..." menu: signed in -> Home (on other users' pages, with the
// user's own avatar), Edit Profile, API Usage, Logout; signed out -> Home, Login.
// The Edit Profile / API Usage dialogs are for the signed-in user (also on other users' lists, as in
// the old app); they are rendered only for a signed-in user.
const renderPage = async (
  c: Context<AppEnv>,
  { userName, isMine, isPrivate, image, isRead, counts, pages, toast, formValue, locale }: PageViewProps,
) => {
  const me = c.var.user;
  const origin = new URL(c.req.url).origin;
  const token = me ? await findPersonalAccessToken(createDb(c.env.DB), me.id) : null;
  return c.render(
    <section class="user-page">
      <header class="user-header">
        <a class="user-identity" href={`/${userName}`}>
          <Avatar image={image} name={userName} selfAvatar={isMine} />
          <h1>{userName}</h1>
        </a>
        <div class="user-header-badges">
          {isMine ? <VisibilityControl userName={userName} isPrivate={isPrivate} locale={locale} /> : null}
          {isPrivate ? null : (
            <button type="button" class="button button-ghost button-xs" popovertarget="rss-dialog" aria-label="RSS" title="RSS">
              <RssIcon />
            </button>
          )}
        </div>
        {/* The "..." menu is a popover="auto": it closes on an outside click and Esc (no JS). */}
        <button type="button" class="button button-ghost button-md user-menu-button" popovertarget="user-menu" aria-label="Menu" title="Menu">
          <EllipsisIcon />
        </button>
        <div id="user-menu" popover="auto" class="menu-popover card menu-list">
              {me ? (
                <>
                  {isMine ? null : (
                    <a class="button button-ghost" href="/">
                      <Avatar image={me.image ?? null} name={me.name} selfAvatar />
                      {t("Home", locale)}
                    </a>
                  )}
                  <button type="button" class="button button-ghost" popovertarget="profile-dialog">
                    <SettingsIcon />
                    {t("Edit Profile", locale)}
                  </button>
                  <button type="button" class="button button-ghost" popovertarget="api-dialog">
                    <ChevronsLeftRightEllipsisIcon />
                    {t("API Usage", locale)}
                  </button>
                  <hr />
                  <form method="post" action="/logout">
                    <button type="submit" class="button button-ghost">
                      <LogOutIcon />
                      {t("Logout", locale)}
                    </button>
                  </form>
                </>
              ) : (
                <>
                  <a class="button button-ghost" href="/">
                    <HomeIcon />
                    {t("Home", locale)}
                  </a>
                  <form method="post" action="/login">
                    <button type="submit" class="button button-ghost">
                      <LogInIcon />
                      {t("Login", locale)}
                    </button>
                  </form>
                </>
              )}
            </div>
      </header>
      <ListRegion
        userName={userName}
        isMine={isMine}
        canCopy={me !== null && !isMine}
        isRead={isRead}
        counts={counts}
        pages={pages}
        formValue={formValue}
        locale={locale}
      />
      <div id="toast" class="toast-area">
        <ToastView toast={toast} />
      </div>
      {isPrivate ? null : <RssDialog origin={origin} userName={userName} locale={locale} />}
      {me ? (
        <>
          <ProfileDialog name={me.name} image={me.image ?? null} host={new URL(c.req.url).host} locale={locale} />
          <ApiUsageDialog userName={me.name} token={token ?? ""} origin={origin} locale={locale} />
        </>
      ) : null}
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
  // The response differs by HX-Request (tab switch = fragment, else full page): keep caches apart.
  c.header("Vary", "HX-Request, HX-History-Restore-Request");
  // Tab switch (htmx, so the swap runs in a same-document view transition): only the list region.
  // A history restore (back / forward) asks for the whole page.
  if (isHtmx(c) && c.req.header("HX-History-Restore-Request") !== "true") {
    // htmx sets document.title from a <title> in the response.
    const title = userPageMeta(locale, { userName: owner.name, isRead, isPrivate: owner.private, image: owner.image }).title;
    return c.html(
      <>
        <title>{title}</title>
        <ListRegion
          userName={owner.name}
          isMine={isMine}
          canCopy={Boolean(c.var.user) && !isMine}
          isRead={isRead}
          counts={counts}
          pages={pages}
          locale={locale}
        />
      </>,
    );
  }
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
        <PageItem page={page} userName={owner.name} isMine={isMine} canCopy={c.var.user !== null && !isMine} locale={locale} />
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
    return toastOnly(c, toast);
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
      <ListRegion userName={self.user.name} isMine canCopy={false} isRead={isRead} counts={counts} pages={pages} formValue={formValue} locale={locale} />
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
        <Tabs userName={userName} isMine isRead={isRead} counts={counts} locale={locale} />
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

// "Add to your unread" on someone else's list (old requestAddToMyUnread). Any signed-in user; the page
// is looked up by id only (old behavior, decision 12). Old UI: a success toast, nothing on error.
userPage.post("/:userName/pages/:pageId/copy", async (c) => {
  const me = c.var.user;
  const ok = me ? await copyPageToUser(createDb(c.env.DB), me.id, c.req.param("pageId")) : false;
  if (!isHtmx(c)) return c.redirect(`/${c.req.param("userName")}`, 303);
  return toastOnly(c, ok ? { type: "success", message: t("Added to your unread", c.var.locale) } : null);
});

// "Mark all as read" (old requestMarkAllAsRead, confirm in the UI). Re-renders the Unread tab.
userPage.post("/:userName/pages/read-all", async (c) => {
  const self = await loadSelf(c);
  if (!self) return c.notFound();
  await markAllPagesRead(self.db, self.user.id);
  if (!isHtmx(c)) return c.redirect(listHref(self.user.name, false), 303);
  const locale = c.var.locale;
  const { counts, pages } = await renderRegion(c, { userId: self.user.id, userName: self.user.name, isMine: true, isRead: false }, null);
  return c.html(
    <>
      <ListRegion userName={self.user.name} isMine canCopy={false} isRead={false} counts={counts} pages={pages} locale={locale} />
      <Partial target="#toast" swap="innerHTML">
        <ToastView toast={{ type: "success", message: t("Marked all as read", locale) }} />
      </Partial>
    </>,
  );
});
