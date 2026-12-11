// RSS, robots.txt and sitemap.xml, byte-compatible with the old app's output
// (docs/rebuild/00-inventory.md 6.6-6.8):
// - RSS: the `rss` npm package 1.2.2 (+ `xml` 1.0.1) with `feed.xml({ indent: true })`.
// - robots.txt / sitemap.xml: Next.js 15.5 resolveRobots / resolveSitemap.
// test/public-urls checks the output against golden files produced with those packages.
import { asc, and, eq } from "drizzle-orm";

import * as schema from "./db/schema";
import type { PageRow } from "./pages/repository";
import type { Db } from "./pages/repository";
import { SITE_URL } from "./views/meta";

// ---------- RSS ----------

// xml package escapeForXML (text nodes and attribute values).
const escapeXml = (value: string) =>
  value.replace(/[&"<>']/g, (ch) => ({ "&": "&amp;", '"': "&quot;", "'": "&apos;", "<": "&lt;", ">": "&gt;" })[ch]!);

// xml package `_cdata`: "]]>" is split across two CDATA sections.
const cdata = (value: string) => `<![CDATA[${value}`.replace(/\]\]>/g, "]]]]><![CDATA[>") + "]]>";

export type FeedItem = { title: string; description: string; url: string; date: Date };

// `rss` package output for { title, site_url, feed_url } and items { title, description, url, date }:
// - channel description = title; generator "RSS for Node"; lastBuildDate = now.
// - item title "" -> "No title"; an empty description is left out; guid = url with isPermaLink="true".
// - Dates with toUTCString(); 4-space indent; no newline after </rss>.
export const buildRss = (
  { title, siteUrl, feedUrl }: { title: string; siteUrl: string; feedUrl: string },
  items: FeedItem[],
  now: Date = new Date(),
): string => {
  const i1 = "    ";
  const i2 = i1.repeat(2);
  const i3 = i1.repeat(3);
  const lines = [
    `<?xml version="1.0" encoding="UTF-8"?><rss xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:atom="http://www.w3.org/2005/Atom" version="2.0">`,
    `${i1}<channel>`,
    `${i2}<title>${cdata(title)}</title>`,
    `${i2}<description>${cdata(title)}</description>`,
    `${i2}<link>${escapeXml(siteUrl)}</link>`,
    `${i2}<generator>RSS for Node</generator>`,
    `${i2}<lastBuildDate>${now.toUTCString()}</lastBuildDate>`,
    `${i2}<atom:link href="${escapeXml(feedUrl)}" rel="self" type="application/rss+xml"/>`,
  ];
  for (const item of items) {
    lines.push(`${i2}<item>`);
    lines.push(`${i3}<title>${cdata(item.title || "No title")}</title>`);
    if (item.description) lines.push(`${i3}<description>${cdata(item.description)}</description>`);
    if (item.url) lines.push(`${i3}<link>${escapeXml(item.url)}</link>`);
    lines.push(`${i3}<guid isPermaLink="${item.url ? "true" : "false"}">${escapeXml(item.url || item.title || "No title")}</guid>`);
    lines.push(`${i3}<pubDate>${item.date.toUTCString()}</pubDate>`);
    lines.push(`${i2}</item>`);
  }
  lines.push(`${i1}</channel>`);
  lines.push(`</rss>`);
  return lines.join("\n");
};

// Feed items for a user's unread (isRead = false) or read list: all pages, readAt desc, createdAt desc.
// date: read -> readAt ?? createdAt, unread -> createdAt (old route).
export const feedItems = (pages: PageRow[], isRead: boolean): FeedItem[] =>
  pages.map((page) => ({
    title: page.title,
    description: page.description,
    url: page.url,
    date: isRead ? (page.readAt ?? page.createdAt) : page.createdAt,
  }));

export const RSS_CONTENT_TYPE = "application/rss+xml; charset=utf-8";

// ---------- robots.txt ----------

export const ROBOTS_TXT = [
  "User-Agent: *",
  "Allow: /",
  "Disallow: /api/",
  "Disallow: /welcome",
  "",
  `Host: ${SITE_URL}`,
  `Sitemap: ${SITE_URL}/sitemap.xml`,
  "",
].join("\n");

// Next.js metadata route headers (robots.ts / sitemap.ts).
export const METADATA_ROUTE_CACHE_CONTROL = "public, max-age=0, must-revalidate";

// ---------- sitemap.xml ----------

type SitemapEntry = {
  url: string;
  lastModified: Date;
  changeFrequency: string;
  priority: number;
  languages?: Record<string, string>;
};

// Public (private = false) and registered (registerCompleted = true) users. The old findMany had no
// orderBy; here the order is fixed by createdAt, then id.
export const sitemapUsers = (db: Db) =>
  db
    .select({ name: schema.user.name, updatedAt: schema.user.updatedAt })
    .from(schema.user)
    .where(and(eq(schema.user.private, false), eq(schema.user.registerCompleted, true)))
    .orderBy(asc(schema.user.createdAt), asc(schema.user.id));

export const buildSitemap = (users: { name: string; updatedAt: Date }[], now: Date = new Date()): string => {
  const languages = { ja: `${SITE_URL}/`, en: `${SITE_URL}/en` };
  const entries: SitemapEntry[] = [
    { url: `${SITE_URL}/`, lastModified: now, changeFrequency: "weekly", priority: 1, languages },
    { url: `${SITE_URL}/en`, lastModified: now, changeFrequency: "weekly", priority: 0.9, languages },
    ...users.map((user) => ({
      // Next.js did not escape <loc>; names normally have only [a-zA-Z0-9_-], so escaping only
      // matters for odd auto-generated names and keeps the XML well-formed.
      url: `${SITE_URL}/${escapeXml(user.name)}`,
      lastModified: user.updatedAt,
      changeFrequency: "daily",
      priority: 0.6,
    })),
  ];
  let content = '<?xml version="1.0" encoding="UTF-8"?>\n';
  content += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n';
  for (const entry of entries) {
    content += "<url>\n";
    content += `<loc>${entry.url}</loc>\n`;
    for (const [lang, href] of Object.entries(entry.languages ?? {})) {
      content += `<xhtml:link rel="alternate" hreflang="${lang}" href="${href}" />\n`;
    }
    content += `<lastmod>${entry.lastModified.toISOString()}</lastmod>\n`;
    content += `<changefreq>${entry.changeFrequency}</changefreq>\n`;
    content += `<priority>${entry.priority}</priority>\n`;
    content += "</url>\n";
  }
  content += "</urlset>\n";
  return content;
};
