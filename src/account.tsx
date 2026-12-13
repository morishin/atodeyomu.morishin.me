// Account settings of the signed-in user: the old Header dialogs (ChangeVisibilityDialog,
// ProfileSettingsDialog, ApiUsageDialog) and their Server Actions, on main under src/app/[userName].
//
// The dialogs are rendered into the list page (src/user-page.tsx) as HTML `popover` elements, opened by
// `popovertarget` buttons: no client JS. Forms post to the routes below (CSRF-checked); htmx requests
// get fragments / toasts, plain form posts get a 303 back to the list.
//
// Routes (internal, not an external contract). The path user must be the signed-in user, else 404:
// - POST /:userName/settings/visibility  private=1|0 (old requestChangeVisibility, then location.reload())
// - POST /:userName/settings/name        name (old requestUpdateUserName from "Edit Profile")
// - POST /:userName/settings/picture     multipart `image` (old requestProfilePicture), stored in R2
// - POST /:userName/settings/token       rotate the personal access token (old requestAccessTokenRotate)
import { Hono } from "hono";
import type { Context } from "hono";
import { csrf } from "hono/csrf";

import { createDb } from "./auth";
import type { AppEnv } from "./env";
import { storeProfilePicture } from "./images";
import type { ImageError } from "./images";
import type { Locale } from "./i18n";
import { t } from "./i18n";
import { rotatePersonalAccessToken, saveUserName, setUserImage, setUserPrivate } from "./users";
import { GlobeIcon, LockIcon, RefreshCcwIcon } from "./views/icons";
import { CopyButton, Dialog, Partial, ToastView, isHtmx, toastOnly } from "./views/ui";

export const account = new Hono<AppEnv>();

account.use("/:userName/settings/*", csrf());

// ---------- views ----------

// Old ChangeVisibilityDialog: the trigger is the Private / Public badge next to the name (owner only).
export const VisibilityControl = ({ userName, isPrivate, locale }: { userName: string; isPrivate: boolean; locale: Locale }) => {
  const current = t(isPrivate ? "private" : "public", locale);
  const next = t(isPrivate ? "public" : "private", locale);
  return (
    <>
      <button type="button" class={isPrivate ? "badge badge-button badge-solid" : "badge badge-button"} popovertarget="visibility-dialog">
        {isPrivate ? <LockIcon class="badge-icon" /> : <GlobeIcon class="badge-icon" />}
        {t(isPrivate ? "Private" : "Public", locale)}
      </button>
      <Dialog id="visibility-dialog" title={t("Change visibility", locale)} description={t("This page is currently {{visibility}}.", locale, { visibility: current })}>
        <form method="post" action={`/${userName}/settings/visibility`} class="dialog-actions">
          <input type="hidden" name="private" value={isPrivate ? "0" : "1"} />
          <button type="button" class="button button-outline" popovertarget="visibility-dialog" popovertargetaction="hide">
            {t("Cancel", locale)}
          </button>
          <button type="submit" class="button button-primary">
            {t("Make {{visibility}}", locale, { visibility: next })}
          </button>
        </form>
      </Dialog>
    </>
  );
};

// The wrapper (display: contents) is what an upload replaces. #profile-preview shows the picked file before
// it is saved (PROFILE_SCRIPT in src/views/renderer.tsx hides #profile-avatar while it is shown).
export const ProfileAvatar = ({ image, name }: { image: string | null; name: string }) => (
  <span id="profile-avatar-wrap" class="avatar-wrap">
    {image ? (
      <img id="profile-avatar" class="avatar avatar-large" src={image} alt="" width="120" height="120" />
    ) : (
      <span id="profile-avatar" class="avatar avatar-large avatar-fallback" aria-hidden="true">
        {name.slice(0, 1).toUpperCase()}
      </span>
    )}
    <img id="profile-preview" class="avatar avatar-large" style="display: none" alt="" width="120" height="120" />
  </span>
);

// Old ProfileSettingsDialog: username (with a confirm) and picture.
export const ProfileDialog = ({ name, image, host, locale }: { name: string; image: string | null; host: string; locale: Locale }) => (
  <Dialog id="profile-dialog" title={t("Edit Profile", locale)} wide>
    <form
      method="post"
      action={`/${name}/settings/name`}
      hx-post={`/${name}/settings/name`}
      hx-confirm={t("Are you sure to update username?", locale)}
      class="dialog-section"
    >
      <label class="dialog-label" for="profile-name">
        {t("Username", locale)}
      </label>
      <span class="name-field name-field-boxed">
        <span class="name-prefix">{host}/</span>
        <input id="profile-name" class="input" type="text" name="name" value={name} data-initial={name} placeholder="your_name" autocomplete="off" required />
      </span>
      <div>
        <button type="submit" class="button button-subtle button-danger" data-save>
          {t("Save Username", locale)}
        </button>
      </div>
    </form>
    <form
      method="post"
      action={`/${name}/settings/picture`}
      enctype="multipart/form-data"
      hx-post={`/${name}/settings/picture`}
      hx-disable="find button"
      class="dialog-section"
    >
      <label class="dialog-label" for="profile-image">
        {t("Picture", locale)}
      </label>
      <ProfileAvatar image={image} name={name} />
      <span class="file-field">
        <input id="profile-image" class="file-input" type="file" name="image" accept="image/jpeg,image/png,image/gif,image/webp" data-initial="" data-preview required />
        <span class="file-name muted" data-empty={t("No file selected", locale)}>
          {t("No file selected", locale)}
        </span>
      </span>
      <div>
        <button type="submit" class="button button-subtle" data-save>
          {t("Save Picture", locale)}
        </button>
      </div>
    </form>
  </Dialog>
);

const curlExample = (origin: string, userName: string, token: string) =>
  // Same text as the old dialog (one line: the old template literal used "\" line continuations).
  `curl -X POST ${origin}/api/users/${userName}/pages -H "Content-Type: application/json" -H "Authorization: Bearer ${token}" -d '{"url": "https://example.com" }'`;

const curlExampleRead = (origin: string, userName: string, token: string) =>
  `curl -X POST ${origin}/api/users/${userName}/pages -H "Content-Type: application/json" -H "Authorization: Bearer ${token}" -d '{"url": "https://example.com", "read": true }'`;

const TokenBlock = ({ userName, token, locale }: { userName: string; token: string; locale: Locale }) => (
  <div id="api-token" class="dialog-section">
    <label class="dialog-label" for="api-token-input">
      {t("Your Access Token", locale)}
    </label>
    <span class="token-row">
      <input id="api-token-input" class="input code-input" type="text" readonly value={token} />
      <CopyButton target="api-token-input" label={t("Copy", locale)} />
      <form
        method="post"
        action={`/${userName}/settings/token`}
        hx-post={`/${userName}/settings/token`}
        hx-target="#api-token"
        hx-swap="outerHTML"
        hx-confirm={t("Are you sure you want to rotate the access token? This will invalidate the current access token.", locale)}
      >
        <button type="submit" class="button button-outline button-danger button-icon" aria-label="Rotate Access Token" title="Rotate Access Token">
          <RefreshCcwIcon />
        </button>
      </form>
    </span>
  </div>
);

const CurlBlock = ({ origin, userName, token }: { origin: string; userName: string; token: string }) => (
  <textarea id="api-curl" class="input code-input" readonly rows={9}>
    {curlExample(origin, userName, token)}
    {"\n\n"}
    {curlExampleRead(origin, userName, token)}
  </textarea>
);

const Section = ({ title, children }: { title: string; children?: unknown }) => (
  <details class="dialog-collapsible">
    <summary>{title}</summary>
    {children}
  </details>
);

const Step = ({ text, children }: { text: string; children?: unknown }) => (
  <li>
    <span>{text}</span>
    {children ? <div class="step-body">{children}</div> : null}
  </li>
);

const Shot = ({ src, width, height }: { src: string; width: number; height: number }) => (
  <img class="step-image" src={src} width={width} height={height} alt="" loading="lazy" />
);

const DownloadLink = ({ href, icon, iconWidth, iconHeight, locale }: { href: string; icon: string; iconWidth: number; iconHeight: number; locale: Locale }) => (
  <a class="button button-subtle download-link" href={href} target="_blank">
    <img src={icon} width={iconWidth} height={iconHeight} alt="" />
    {t("Download", locale)}
  </a>
);

// Old ApiUsageDialog: the token (rotate with a confirm), a cURL example and the client guides.
export const ApiUsageDialog = ({ userName, token, origin, locale }: { userName: string; token: string; origin: string; locale: Locale }) => (
  <Dialog id="api-dialog" title={t("API Usage", locale)} description={t("You can also add pages to the list via API.", locale)} wide>
    <TokenBlock userName={userName} token={token} locale={locale} />
    <Section title={t("Add a page via cURL", locale)}>
      <p class="dialog-description">{t('Add "read": true to the body to add the page as already read (useful for Shortcuts that save pages you have already read).', locale)}</p>
      <CurlBlock origin={origin} userName={userName} token={token} />
    </Section>
    {/* Old: this section title was not translated. */}
    <Section title="Add a page via iOS share sheet">
      <p class="dialog-description">{t("You can add a page from the share sheet by using iOS Shortcuts.", locale)}</p>
      <ol class="steps">
        <Step text={t("Download the shortcut.", locale)}>
          <DownloadLink href="https://www.icloud.com/shortcuts/49d2a7898efe4f8b86406fb58a58fa1c" icon="/shortcut.png" iconWidth={32} iconHeight={32} locale={locale} />
        </Step>
        <Step text={t("Setup the shortcut", locale)}>
          <Shot src="/configure_shortcut.png" width={948} height={614} />
        </Step>
        <Step text={t("Available in the share sheet opened from Safari.", locale)}>
          <Shot src="/share_sheet.png" width={609} height={282} />
        </Step>
      </ol>
    </Section>
    <Section title={t("Add a page via Android share menu", locale)}>
      <p class="dialog-description">{t("You can add a page from the share menu.", locale)}</p>
      <ol class="steps">
        <Step text={t("Add to Home screen. (Install it as PWA)", locale)}>
          <Shot src="/android-share-1.png" width={948} height={614} />
        </Step>
        <Step text={t("Available in the share menu from browser.", locale)}>
          <Shot src="/android-share-2.png" width={948} height={614} />
        </Step>
      </ol>
    </Section>
    <Section title={t("Add a page via Chrome Extension", locale)}>
      <p class="dialog-description">{t("You can add a page by using a Chrome Extension.", locale)}</p>
      <ol class="steps">
        <Step text={t("Download the Chrome Extension.", locale)}>
          <DownloadLink
            href="https://chromewebstore.google.com/detail/atode-yomu-client/dannfglgdahhnfmofngclkoicbikicgj"
            icon="/chrome.svg"
            iconWidth={28}
            iconHeight={28}
            locale={locale}
          />
        </Step>
        <Step text={t("Setup the extension", locale)}>
          <Shot src="/configure_chrome_extension.png" width={909} height={421} />
        </Step>
        <Step text={t("Click the extension button on the page you want to add.", locale)}>
          <Shot src="/usage_chrome_extension.png" width={591} height={278} />
        </Step>
      </ol>
    </Section>
    <Section title={t("Add a page via Alfred Workflow", locale)}>
      <p class="dialog-description">{t("You can add a page by using Alfred Workflow.", locale)}</p>
      <ol class="steps">
        <Step text={t("Download the Alfred Workflow.", locale)}>
          <DownloadLink href="/atodeyomu.alfredworkflow" icon="/alfred.png" iconWidth={32} iconHeight={26} locale={locale} />
        </Step>
        <Step text={t("Setup the workflow", locale)}>
          <Shot src="/import_alfred.png" width={562} height={250} />
        </Step>
        <Step text={t("Run the workflow with the URL you want to add.", locale)}>
          <Shot src="/execute_alfred.png" width={764} height={172} />
        </Step>
      </ol>
    </Section>
    <Section title={t("MCP (AI assistants)", locale)}>
      <p class="dialog-description">{t("MCP server URL", locale)}</p>
      <textarea id="mcp-url" class="input code-input" readonly rows={1}>
        {`${origin}/mcp`}
      </textarea>
      <p class="dialog-description">
        {t("OAuth: an AI client that supports OAuth connects by adding this URL as a custom connector and signing in with Google. No token is needed.", locale)}
      </p>
      <p class="dialog-description">
        {t("Header: for an AI client that does not support OAuth, send the same personal access token as the API in this request header. Rotating the token above also disables the old token for MCP.", locale)}
      </p>
      <textarea id="mcp-auth" class="input code-input" readonly rows={1}>
        {"Authorization: Bearer <your personal access token>"}
      </textarea>
      <p class="dialog-description">{t("Tools", locale)}</p>
      <ul>
        <li>{t("add_page: add a page (url, read: optional, default unread)", locale)}</li>
        <li>{t("list_pages: list pages (tab: unread or read, limit, cursor)", locale)}</li>
        <li>{t("mark_read: mark a page as read or unread (pageId, read)", locale)}</li>
      </ul>
    </Section>
  </Dialog>
);

// ---------- helpers ----------

const loadSelf = (c: Context<AppEnv>) => {
  const user = c.var.user;
  if (!user || user.name !== c.req.param("userName")) return null;
  return { db: createDb(c.env.DB), user };
};

const backToList = (c: Context<AppEnv>, userName: string) => c.redirect(`/${userName}`, 303);

// ---------- routes ----------

account.post("/:userName/settings/visibility", async (c) => {
  const self = loadSelf(c);
  if (!self) return c.notFound();
  const form = await c.req.formData();
  // Old: Boolean(Number(private)).
  await setUserPrivate(self.db, self.user.id, Boolean(Number(form.get("private"))));
  // Old: location.reload() after success.
  if (isHtmx(c)) {
    c.header("HX-Refresh", "true");
    return c.body(null, 200);
  }
  return backToList(c, self.user.name);
});

account.post("/:userName/settings/name", async (c) => {
  const self = loadSelf(c);
  if (!self) return c.notFound();
  const form = await c.req.formData();
  const name = form.get("name");
  const locale = c.var.locale;
  const error =
    typeof name === "string" ? await saveUserName(self.db, self.user.id, name, locale) : "Unexpected error occurred";
  if (error) {
    // Old: an error toast with the message.
    if (isHtmx(c)) return toastOnly(c, { type: "error", message: error });
    return c.text(error, 400);
  }
  // Old: "Username updated" toast, then location.href = /{name} (the navigation replaces the toast).
  if (isHtmx(c)) {
    c.header("HX-Redirect", `/${name}`);
    return c.body(null, 200);
  }
  return c.redirect(`/${name}`, 303);
});

const pictureErrorMessage = (_error: ImageError | "missing") =>
  // Old: "Failed to update profile picture" (English only) for a failed Server Action; the old
  // client-side size check showed "Error: FILE_TOO_LARGE".
  "Failed to update profile picture";

account.post("/:userName/settings/picture", async (c) => {
  const self = loadSelf(c);
  if (!self) return c.notFound();
  const locale = c.var.locale;
  // Refuse an oversized body before parsing the multipart form (the old Server Action limit was 5mb
  // for the whole request; allow some room for the multipart framing).
  const length = Number(c.req.header("content-length") ?? "0");
  let result: Awaited<ReturnType<typeof storeProfilePicture>> | { ok: false; error: "missing" };
  if (length > 6 * 1024 * 1024) {
    result = { ok: false, error: "tooLarge" };
  } else {
    const form = await c.req.formData();
    const file = form.get("image");
    result =
      file instanceof File
        ? await storeProfilePicture(c.env, c.req.url, self.user.name, new Uint8Array(await file.arrayBuffer()))
        : { ok: false, error: "missing" };
  }
  if (!result.ok) {
    if (isHtmx(c)) return toastOnly(c, { type: "error", message: pictureErrorMessage(result.error) });
    return c.text(pictureErrorMessage(result.error), result.error === "tooLarge" ? 413 : 400);
  }
  await setUserImage(self.db, self.user.id, result.url);
  if (!isHtmx(c)) return backToList(c, self.user.name);
  // Old: "Profile picture updated" toast, the dialog closes, and the new picture shows after
  // revalidatePath("/"). Here: update the dialog preview and, on the user's own list, the header avatar.
  c.header("HX-Reswap", "none");
  return c.html(
    <>
      <Partial target="#profile-avatar-wrap" swap="outerHTML">
        <ProfileAvatar image={result.url} name={self.user.name} />
      </Partial>
      <Partial target=".self-avatar" swap="outerHTML">
        <img class="avatar self-avatar" src={result.url} alt="" width="40" height="40" />
      </Partial>
      <Partial target="#toast" swap="innerHTML">
        <ToastView toast={{ type: "success", message: t("Profile picture updated", locale) }} />
      </Partial>
    </>,
  );
});

account.post("/:userName/settings/token", async (c) => {
  const self = loadSelf(c);
  if (!self) return c.notFound();
  const token = await rotatePersonalAccessToken(self.db, self.user.id);
  if (!isHtmx(c)) return backToList(c, self.user.name);
  const origin = new URL(c.req.url).origin;
  return c.html(
    <>
      <TokenBlock userName={self.user.name} token={token} locale={c.var.locale} />
      <Partial target="#api-curl" swap="outerHTML">
        <CurlBlock origin={origin} userName={self.user.name} token={token} />
      </Partial>
    </>,
  );
});
