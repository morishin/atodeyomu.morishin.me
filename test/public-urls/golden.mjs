// Golden for the public URL contract test: what the OLD app's libraries produce for the fixture data.
//
// - RSS: the old route (main:src/app/[userName]/rss/route.ts) built with the old `rss` package.
// - robots.txt / sitemap.xml: the old robots.ts / sitemap.ts data passed through Next.js'
//   resolveRobots / resolveSitemap (the functions that serialize them).
//
// The old app itself is not started (it needs PostgreSQL); its libraries are loaded from a checkout
// of the old app with node_modules installed (read-only):
//   OLD_REPO=/path/to/old/checkout node test/public-urls/golden.mjs
// Host-dependent values use the origin "http://APP"; the test replaces the real origin with it.
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { orderedIds, pages, users } from "./fixtures.mjs";

const oldRepo = process.env.OLD_REPO;
if (!oldRepo) throw new Error("Set OLD_REPO to the old app checkout (with node_modules)");
const require = createRequire(path.join(oldRepo, "package.json"));
const RSS = require("rss");
const { resolveRobots, resolveSitemap } = require("next/dist/build/webpack/loaders/metadata/resolve-route-data.js");

const APP = "http://APP";
const SITE_URL = "https://atodeyomu.morishin.me";
const byId = new Map(pages.map((p) => [p.id, p]));

// Old i18n results (main:src/lib/i18n/strings.ts) for the feed title.
const feedTitle = (name, isRead, lang) =>
  lang === "ja"
    ? `${name}の${isRead ? "既読" : "未読"} | あとで読む`
    : `${name}'s ${isRead ? "reads" : "unreads"} | ato de yomu`;

// ---- Same as main:src/app/[userName]/rss/route.ts after the DB query ----
const rss = (user, isRead, lang, feedUrl) => {
  const feed = new RSS({ title: feedTitle(user.name, isRead, lang), site_url: APP, feed_url: feedUrl });
  for (const id of orderedIds(user.id, isRead)) {
    const p = byId.get(id);
    feed.item({
      title: p.title,
      description: p.description,
      url: p.url,
      date: new Date(isRead ? (p.readAt ?? p.createdAt) : p.createdAt),
    });
  }
  return feed.xml({ indent: true });
};

// ---- main:src/app/robots.ts ----
const robots = resolveRobots({
  rules: [{ userAgent: "*", allow: "/", disallow: ["/api/", "/welcome"] }],
  sitemap: `${SITE_URL}/sitemap.xml`,
  host: SITE_URL,
});

// ---- main:src/app/sitemap.ts, with the fixture's public + registered users only ----
const now = new Date();
const sitemapUsers = Object.values(users).filter((u) => !u.private && u.registerCompleted);
const sitemap = resolveSitemap([
  {
    url: `${SITE_URL}/`,
    lastModified: now,
    changeFrequency: "weekly",
    priority: 1,
    alternates: { languages: { ja: `${SITE_URL}/`, en: `${SITE_URL}/en` } },
  },
  {
    url: `${SITE_URL}/en`,
    lastModified: now,
    changeFrequency: "weekly",
    priority: 0.9,
    alternates: { languages: { ja: `${SITE_URL}/`, en: `${SITE_URL}/en` } },
  },
  ...sitemapUsers.map((u) => ({
    url: `${SITE_URL}/${u.name}`,
    lastModified: new Date(u.updatedAt),
    changeFrequency: "daily",
    priority: 0.6,
  })),
]);

const golden = {
  "rss-unread-ja": rss(users.pub, false, "ja", `${APP}/${users.pub.name}/rss`),
  "rss-read-en": rss(users.pub, true, "en", `${APP}/${users.pub.name}/rss?read=1`),
  "rss-read-2-ja": rss(users.pub, true, "ja", `${APP}/${users.pub.name}/rss?read=2`),
  "robots.txt": robots,
  "sitemap.xml": sitemap,
};
const out = new URL("./golden.json", import.meta.url);
writeFileSync(out, JSON.stringify(golden, null, 2) + "\n");
console.log(`wrote ${Object.keys(golden).length} entries to ${out.pathname}`);
