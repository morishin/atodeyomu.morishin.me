// <head> metadata, ported from the old Next.js metadata (docs/rebuild/00-inventory.md 6.2-6.5).
//
// The old app declared metadata in the root layout and overrode it per page. Next.js merges the two
// per top-level key: a page's `alternates`, `openGraph`, `twitter` or `robots` replaces the layout's
// whole object (e.g. /{userName} has no hreflang links because it sets its own `alternates`). The
// builders below produce the merged result for each page directly.
//
// URLs are made absolute against SITE_URL (old `metadataBase`, a constant, not the request host);
// "/" becomes the bare origin like Next.js' resolveAbsoluteUrlWithPathname.
import type { Locale } from "../i18n";
import { ogLocale, t } from "../i18n";

export const SITE_URL = "https://atodeyomu.morishin.me";

export const absoluteUrl = (path: string): string => {
  if (/^[a-z][a-z0-9+.-]*:/i.test(path)) return path;
  return path === "/" ? SITE_URL : `${SITE_URL}${path}`;
};

export type OgImage = { url: string; width?: number; height?: number; alt?: string };

export type HeadMeta = {
  title: string;
  description: string | null;
  applicationName: string | null;
  keywords: string[] | null;
  author: string | null;
  creator: string | null;
  publisher: string | null;
  canonical: string | null;
  // hreflang -> absolute URL
  languages: Record<string, string> | null;
  rss: { href: string; title: string } | null;
  robots: string | null;
  googlebot: string | null;
  manifest: string | null;
  og: {
    title?: string;
    description?: string;
    url?: string;
    siteName?: string;
    locale?: string;
    type?: string;
    image?: OgImage;
  } | null;
  twitter: { card: string; title?: string; description?: string; image?: string } | null;
};

const KEYWORDS = [
  "あとで読む",
  "後で読む",
  "リーディングリスト",
  "未読管理",
  "ブックマーク",
  "あとで読むアプリ",
  "read it later",
  "read later app",
  "reading list app",
  "bookmark manager",
  "save articles to read later",
  "Readwise alternative",
  "Pocket alternative",
  "Instapaper alternative",
];

const LANGUAGES = { ja: absoluteUrl("/"), en: absoluteUrl("/en"), "x-default": absoluteUrl("/") };

export const siteTitle = (locale: Locale) => t("ato de yomu", locale);
const siteDescription = (locale: Locale) =>
  t("Save web pages to read later, track your reading history, and share your lists—or keep them private.", locale);
const defaultOgImage = (locale: Locale) => (locale === "ja" ? "/og-image-ja.png" : "/og-image.png");

// Root layout metadata (old src/app/layout.tsx). Used as is by `/` and as the base of other pages.
// `title` is the page's own title (template "%s | {site title}"), omitted for the default title.
export const layoutMeta = (locale: Locale, title?: string): HeadMeta => {
  const site = siteTitle(locale);
  const description = siteDescription(locale);
  const ogImage = defaultOgImage(locale);
  return {
    title: title === undefined ? site : `${title} | ${site}`,
    description,
    applicationName: site,
    keywords: KEYWORDS,
    author: "morishin",
    creator: "morishin",
    publisher: "morishin",
    canonical: absoluteUrl("/"),
    languages: LANGUAGES,
    rss: null,
    robots: "index, follow",
    googlebot: "index, follow, max-image-preview:large, max-snippet:-1",
    manifest: locale === "ja" ? "/manifest-ja.json" : "/manifest.json",
    og: {
      title: site,
      siteName: site,
      description,
      type: "website",
      url: SITE_URL,
      locale: ogLocale(locale),
      image: { url: absoluteUrl(ogImage), width: 630, height: 630, alt: site },
    },
    twitter: { card: "summary_large_image", title: site, description, image: absoluteUrl(ogImage) },
  };
};

// /en (old src/app/en/page.tsx). Its openGraph replaces the layout's (no image / site name / type);
// twitter is still the layout's. The locale is always en here.
const EN_TITLE = "ato de yomu — read it later app";
export const enLandingMeta = (): HeadMeta => ({
  ...layoutMeta("en"),
  title: EN_TITLE,
  description:
    "ato de yomu is a free read-it-later app and reading list. Save web pages from any device, track unread/read, and share your list via RSS or keep it private.",
  canonical: absoluteUrl("/en"),
  languages: LANGUAGES,
  og: {
    title: EN_TITLE,
    description:
      "A simple, free read-it-later app. Save pages in one tap, track what you've read, and share your list or keep it private.",
    url: absoluteUrl("/en"),
    locale: "en_US",
  },
});

// Pages with `robots: noindex, nofollow` and no other metadata of their own (/welcome, dev login).
export const noindexMeta = (locale: Locale, title?: string): HeadMeta => ({
  ...layoutMeta(locale, title),
  robots: "noindex, nofollow",
  googlebot: null,
});

// /{userName} (old generateMetadata in src/app/[userName]/page.tsx).
export const userPageMeta = (
  locale: Locale,
  { userName, isRead, isPrivate, image }: { userName: string; isRead: boolean; isPrivate: boolean; image: string | null },
): HeadMeta => {
  const site = siteTitle(locale);
  const title = t(isRead ? "{{username}}'s reads" : "{{username}}'s unreads", locale, { username: userName });
  const ogTitle = `${title} | ${site}`;
  const description =
    locale === "ja"
      ? `${userName} さんのあとで読むリスト。未読・既読のウェブページをあとで読むで管理しています。`
      : `${userName}'s reading list on ato de yomu — web pages saved for later, tracked as unread and read.`;
  const ogImageUrl = absoluteUrl(image ?? defaultOgImage(locale));
  const canonicalPath = `/${userName}`;
  return {
    ...layoutMeta(locale, title),
    description,
    canonical: absoluteUrl(canonicalPath),
    languages: null,
    rss: isPrivate ? null : { href: absoluteUrl(`${canonicalPath}/rss`), title: `${userName} — ${locale === "ja" ? "あとで読む" : "ato de yomu"} RSS` },
    robots: isPrivate ? "noindex, nofollow" : "index, follow",
    googlebot: null,
    og: {
      title: ogTitle,
      siteName: site,
      description,
      type: "website",
      url: absoluteUrl(canonicalPath),
      locale: ogLocale(locale),
      image: { url: ogImageUrl, width: 630, height: 630, alt: `${userName} — ${site}` },
    },
    twitter: { card: "summary", title: ogTitle, description, image: ogImageUrl },
  };
};
