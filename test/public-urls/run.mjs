// Contract test for the public URLs (T21-T32 in docs/rebuild/03-roadmap.md 6.2, C-41-C-51 in
// docs/rebuild/02-migration-plan.md), plus the rebuild's reserved usernames and CSRF checks (W1-W3).
//
// - Expectations are the old app's behavior from its source (docs/rebuild/00-inventory.md 6.1-6.8).
// - RSS, robots.txt and sitemap.xml are also compared byte for byte (after replacing the origin and
//   the build time) with test/public-urls/golden.json, produced by golden.mjs from the old app's
//   `rss` package and Next.js serializers.
// - Seeds the users pubtest / pubtestprivate / pubtestunreg into the local D1 (fixtures.mjs).
// - Cases that need a signed-in user use /dev/login, so start the dev server with DEV_LOGIN=1:
//     npx wrangler dev --local --port 3001 --var DEV_LOGIN:1
//     node test/public-urls/run.mjs --app http://localhost:3001
//   Without it those checks are reported as skipped.
import { readFileSync } from "node:fs";
import http from "node:http";
import { parseArgs } from "node:util";

import { orderedIds, seed, users } from "./fixtures.mjs";

const { values: args } = parseArgs({
  options: { app: { type: "string", default: "http://localhost:3001" } },
});
const app = args.app.replace(/\/$/, "");
const SITE = "https://atodeyomu.morishin.me";
const golden = JSON.parse(readFileSync(new URL("./golden.json", import.meta.url), "utf8"));

// ---------- HTTP ----------

// node:http rather than fetch: fetch (undici) adds "Accept-Language: *" to every request, and the
// "no Accept-Language" case must send none. Redirects are not followed.
const request = (path, { headers = {}, cookie, method = "GET", body } = {}) =>
  new Promise((resolve, reject) => {
    const h = { ...headers };
    if (cookie) h.Cookie = cookie;
    if (body !== undefined) h["Content-Length"] = Buffer.byteLength(body);
    const req = http.request(`${app}${path}`, { method, headers: h }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const buf = Buffer.concat(chunks);
        const responseHeaders = new Headers();
        for (const [k, v] of Object.entries(res.headers)) for (const x of [v].flat()) responseHeaders.append(k, x);
        resolve({ status: res.statusCode, headers: responseHeaders, text: buf.toString("utf8"), buf });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });

// Sign in through /dev/login. Returns a Cookie header value, or null when DEV_LOGIN is off.
const devLogin = async (email) => {
  const res = await fetch(`${app}/dev/login`, {
    method: "POST",
    body: new URLSearchParams({ email }),
    redirect: "manual",
  });
  if (res.status !== 302) return null;
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
};

// ---------- HTML helpers ----------

const unescapeHtml = (s) =>
  s.replace(/&(amp|lt|gt|quot|#39|#x27);/g, (_, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", "#x27": "'" })[e]);
const attrs = (tag) => {
  const out = {};
  for (const m of tag.matchAll(/([a-zA-Z:-]+)="([^"]*)"/g)) out[m[1].toLowerCase()] = unescapeHtml(m[2]);
  return out;
};
const tags = (html, name) => [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, "g"))].map((m) => attrs(m[0]));
const meta = (html, key) => {
  const found = tags(html, "meta").filter((a) => a.name === key || a.property === key);
  return found.length ? found.map((a) => a.content) : null;
};
const links = (html, rel) => tags(html, "link").filter((a) => a.rel === rel);
const titleOf = (html) => {
  const m = html.match(/<title>([^<]*)<\/title>/);
  return m ? unescapeHtml(m[1]) : null;
};
const htmlLang = (html) => html.match(/<html lang="([^"]*)"/)?.[1] ?? null;
const listIds = (html) => [...html.matchAll(/<li class="page-item" id="page-([^"]+)"/g)].map((m) => m[1]);

// ---------- checks ----------

const check = (errors, label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) errors.push(`${label}: got ${a}, want ${e}`);
};
const checkTrue = (errors, label, value) => {
  if (!value) errors.push(label);
};

// Metadata of /{userName} (old generateMetadata, 00-inventory 6.4) merged with the root layout.
const checkUserMeta = (errors, html, { name, isRead, locale, isPrivate, image }) => {
  const site = locale === "ja" ? "あとで読む" : "ato de yomu";
  const title = locale === "ja" ? `${name}の${isRead ? "既読" : "未読"}` : `${name}'s ${isRead ? "reads" : "unreads"}`;
  const description =
    locale === "ja"
      ? `${name} さんのあとで読むリスト。未読・既読のウェブページをあとで読むで管理しています。`
      : `${name}'s reading list on ato de yomu — web pages saved for later, tracked as unread and read.`;
  const ogImage = image ?? `${SITE}/${locale === "ja" ? "og-image-ja.png" : "og-image.png"}`;
  check(errors, "<html lang>", htmlLang(html), locale);
  check(errors, "<title>", titleOf(html), `${title} | ${site}`);
  check(errors, "description", meta(html, "description"), [description]);
  check(errors, "robots", meta(html, "robots"), [isPrivate ? "noindex, nofollow" : "index, follow"]);
  check(errors, "googlebot (replaced by the page's robots)", meta(html, "googlebot"), null);
  check(errors, "canonical", links(html, "canonical").map((l) => l.href), [`${SITE}/${name}`]);
  check(errors, "hreflang (page alternates replace the layout's)", links(html, "alternate").filter((l) => l.hreflang).length, 0);
  check(
    errors,
    "RSS alternate",
    links(html, "alternate").filter((l) => l.type === "application/rss+xml").map((l) => [l.href, l.title]),
    isPrivate ? [] : [[`${SITE}/${name}/rss`, `${name} — ${site} RSS`]],
  );
  check(errors, "og:title", meta(html, "og:title"), [`${title} | ${site}`]);
  check(errors, "og:description", meta(html, "og:description"), [description]);
  check(errors, "og:url", meta(html, "og:url"), [`${SITE}/${name}`]);
  check(errors, "og:site_name", meta(html, "og:site_name"), [site]);
  check(errors, "og:locale", meta(html, "og:locale"), [locale === "ja" ? "ja_JP" : "en_US"]);
  check(errors, "og:type", meta(html, "og:type"), ["website"]);
  check(errors, "og:image", meta(html, "og:image"), [ogImage]);
  check(errors, "og:image size", [meta(html, "og:image:width"), meta(html, "og:image:height")], [["630"], ["630"]]);
  check(errors, "og:image:alt", meta(html, "og:image:alt"), [`${name} — ${site}`]);
  check(errors, "twitter:card", meta(html, "twitter:card"), ["summary"]);
  check(errors, "twitter:title", meta(html, "twitter:title"), [`${title} | ${site}`]);
  check(errors, "twitter:image", meta(html, "twitter:image"), [ogImage]);
  check(errors, "manifest", links(html, "manifest").map((l) => l.href), [locale === "ja" ? "/manifest-ja.json" : "/manifest.json"]);
  check(errors, "application-name", meta(html, "application-name"), [site]);
  checkTrue(errors, "keywords missing", meta(html, "keywords")?.[0]?.startsWith("あとで読む,後で読む,"));
};

const normalizeRss = (text) =>
  text.split(app).join("http://APP").replace(/<lastBuildDate>[^<]*<\/lastBuildDate>/, "<lastBuildDate>*</lastBuildDate>");
const normalizeSitemapNow = (text) => text.replace(/(<loc>https:\/\/atodeyomu\.morishin\.me\/(?:en)?<\/loc>\n(?:<xhtml:link[^\n]*\n)*)<lastmod>[^<]*<\/lastmod>/g, "$1<lastmod>*</lastmod>");
const sitemapBlocks = (text) => [...text.matchAll(/<url>\n[\s\S]*?<\/url>\n/g)].map((m) => m[0]);

const firstDiffLine = (a, b) => {
  const al = a.split("\n");
  const bl = b.split("\n");
  for (let i = 0; i < Math.max(al.length, bl.length); i++) {
    if (al[i] !== bl[i]) return `line ${i + 1}:\n      got:  ${JSON.stringify(al[i])}\n      want: ${JSON.stringify(bl[i])}`;
  }
  return "(identical)";
};

// ---------- cases ----------

const pub = users.pub;
const priv = users.priv;
const unreg = users.unreg;
let ownerCookie = null; // pubtestprivate
let otherCookie = null; // pubtest
const skipped = [];

const cases = [
  {
    id: "T21",
    title: "public /{userName} signed out: 200, unread list (first 20), metadata, no owner controls",
    run: async (e) => {
      const r = await request(`/${pub.name}`);
      check(e, "status", r.status, 200);
      checkUserMeta(e, r.text, { name: pub.name, isRead: false, locale: "ja", isPrivate: false, image: pub.image });
      check(e, "list ids", listIds(r.text), orderedIds(pub.id, false).slice(0, 20));
      checkTrue(e, "tab badges 25 / 3", r.text.includes('未読 <span class="badge">25</span>') && r.text.includes('既読 <span class="badge">3</span>'));
      checkTrue(e, "Load More shown", r.text.includes("さらに読み込む"));
      checkTrue(e, "no add form for visitors", !r.text.includes(`action="/${pub.name}/pages"`));
      checkTrue(e, "no read / delete buttons for visitors", !/\/pages\/[^"]+\/(read|delete)"/.test(r.text));
      checkTrue(e, "Login button for signed-out visitors", r.text.includes('action="/login"'));
      checkTrue(e, "RSS URLs in the header", r.text.includes(`value="${app}/${pub.name}/rss"`) && r.text.includes(`value="${app}/${pub.name}/rss?read=1"`));
      // A public user who has not finished /welcome is still visible to others; no image -> default OG image.
      const u = await request(`/${unreg.name}`, { headers: { "Accept-Language": "en-US,en;q=0.9" } });
      check(e, "unregistered public user: status", u.status, 200);
      checkUserMeta(e, u.text, { name: unreg.name, isRead: false, locale: "en", isPrivate: false, image: null });
    },
  },
  {
    id: "T22",
    title: "/{userName}?read=1: read list, title 'reads', canonical without ?read=1",
    run: async (e) => {
      const r = await request(`/${pub.name}?read=1`, { headers: { "Accept-Language": "en-US,en;q=0.9" } });
      check(e, "status", r.status, 200);
      checkUserMeta(e, r.text, { name: pub.name, isRead: true, locale: "en", isPrivate: false, image: pub.image });
      check(e, "list ids (readAt desc, createdAt desc)", listIds(r.text), orderedIds(pub.id, true));
      checkTrue(e, "no Load More", !r.text.includes("Load More"));
      // Only read=1 selects the Read tab (old searchParams.read === "1").
      const t = await request(`/${pub.name}?read=true`);
      check(e, "?read=true shows Unread", listIds(t.text), orderedIds(pub.id, false).slice(0, 20));
    },
  },
  {
    id: "T23",
    title: "private /{userName}: 404 unless the owner",
    run: async (e) => {
      check(e, "signed out", (await request(`/${priv.name}`)).status, 404);
      check(e, "signed out ?read=1", (await request(`/${priv.name}?read=1`)).status, 404);
      if (!otherCookie || !ownerCookie) return skipped.push("T23 signed-in checks (DEV_LOGIN off)");
      check(e, "another user", (await request(`/${priv.name}`, { cookie: otherCookie })).status, 404);
      const r = await request(`/${priv.name}`, { cookie: ownerCookie });
      check(e, "owner: status", r.status, 200);
      checkUserMeta(e, r.text, { name: priv.name, isRead: false, locale: "ja", isPrivate: true, image: null });
      // The badge opens the "Change visibility" dialog (src/account.tsx).
      checkTrue(e, "owner: Private badge", /<button[^>]*popovertarget="visibility-dialog"[^>]*>(?:(?!<\/button>)[\s\S])*非公開<\/button>/.test(r.text));
      checkTrue(e, "owner: no RSS URLs", !r.text.includes("/rss"));
      checkTrue(e, "owner: add form", r.text.includes(`action="/${priv.name}/pages"`));
      checkTrue(e, "owner: Logout", r.text.includes('action="/logout"'));
    },
  },
  {
    id: "T24",
    title: "unknown user, characters outside [a-zA-Z0-9_-], other letter case: 404",
    run: async (e) => {
      for (const path of ["/pubtest-nobody", "/a.b", "/pub%20test", "/PubTest", "/pubtest%2E"]) {
        const r = await request(path);
        check(e, `${path} status`, r.status, 404);
        if (r.status === 404) checkTrue(e, `${path} is an HTML 404 page`, r.headers.get("content-type")?.startsWith("text/html"));
      }
    },
  },
  {
    id: "T25",
    title: "/{userName}/rss, ?read=1: application/rss+xml, all pages, order, same XML as the old rss package",
    run: async (e) => {
      const variants = [
        ["rss-unread-ja", `/${pub.name}/rss`, {}],
        ["rss-read-en", `/${pub.name}/rss?read=1`, { "Accept-Language": "en" }],
        ["rss-read-2-ja", `/${pub.name}/rss?read=2`, { "Accept-Language": "ja-JP,ja;q=0.9" }],
      ];
      for (const [key, path, headers] of variants) {
        const r = await request(path, { headers });
        check(e, `${path} status`, r.status, 200);
        check(e, `${path} content-type`, r.headers.get("content-type"), "application/rss+xml; charset=utf-8");
        checkTrue(e, `${path} lastBuildDate is an RFC 1123 date`, /<lastBuildDate>\w{3}, \d\d \w{3} \d{4} \d\d:\d\d:\d\d GMT<\/lastBuildDate>/.test(r.text));
        const want = normalizeRss(golden[key]);
        const got = normalizeRss(r.text);
        if (got !== want) e.push(`${path} differs from golden ${key}: ${firstDiffLine(got, want)}`);
      }
      // Unread for read=0 / abc (Boolean(Number(...)) is false).
      for (const q of ["?read=0", "?read=abc", "?read="]) {
        const r = await request(`/${pub.name}/rss${q}`);
        checkTrue(e, `${q} is the unread feed`, r.text.includes("pubtestの未読") && r.text.split("<item>").length - 1 === 25);
      }
      // The old route did not check the name's characters or registration.
      check(e, "unregistered public user's feed", (await request(`/${unreg.name}/rss`)).status, 200);
    },
  },
  {
    id: "T26",
    title: "RSS of a private or unknown user: 404 (also for the owner)",
    run: async (e) => {
      check(e, "private, signed out", (await request(`/${priv.name}/rss`)).status, 404);
      check(e, "unknown user", (await request(`/pubtest-nobody/rss`)).status, 404);
      if (!ownerCookie) return skipped.push("T26 owner check (DEV_LOGIN off)");
      check(e, "private, owner", (await request(`/${priv.name}/rss`, { cookie: ownerCookie })).status, 404);
    },
  },
  {
    id: "T27",
    title: "/ and /en signed out: landing page and metadata; signed in: redirect to the list",
    run: async (e) => {
      const r = await request("/");
      check(e, "/ status", r.status, 200);
      check(e, "/ lang", htmlLang(r.text), "ja");
      check(e, "/ title", titleOf(r.text), "あとで読む");
      check(e, "/ description", meta(r.text, "description"), ["あとで読みたいウェブページを保存して未読管理したりリストを共有することができるリーディングリストアプリです。"]);
      check(e, "/ canonical", links(r.text, "canonical").map((l) => l.href), [SITE]);
      check(e, "/ hreflang", links(r.text, "alternate").map((l) => [l.hreflang, l.href]), [["ja", SITE], ["en", `${SITE}/en`], ["x-default", SITE]]);
      check(e, "/ robots", [meta(r.text, "robots"), meta(r.text, "googlebot")], [["index, follow"], ["index, follow, max-image-preview:large, max-snippet:-1"]]);
      check(e, "/ og", ["og:title", "og:site_name", "og:url", "og:locale", "og:type", "og:image", "og:image:alt"].map((k) => meta(r.text, k)?.[0]), [
        "あとで読む",
        "あとで読む",
        SITE,
        "ja_JP",
        "website",
        `${SITE}/og-image-ja.png`,
        "あとで読む",
      ]);
      check(e, "/ twitter", ["twitter:card", "twitter:image"].map((k) => meta(r.text, k)?.[0]), ["summary_large_image", `${SITE}/og-image-ja.png`]);
      check(e, "/ JSON-LD types", [...r.text.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1])["@type"]), ["SoftwareApplication", "FAQPage"]);
      checkTrue(e, "/ Get Started posts to /login", r.text.includes('action="/login"') && r.text.includes("はじめる"));
      checkTrue(e, "/ See Example links to /morishin", r.text.includes('href="/morishin"'));

      // /en: English whatever Accept-Language says.
      const en = await request("/en", { headers: { "Accept-Language": "ja" } });
      check(e, "/en status", en.status, 200);
      check(e, "/en lang", htmlLang(en.text), "en");
      check(e, "/en title", titleOf(en.text), "ato de yomu — read it later app");
      check(e, "/en canonical", links(en.text, "canonical").map((l) => l.href), [`${SITE}/en`]);
      check(e, "/en hreflang", links(en.text, "alternate").map((l) => [l.hreflang, l.href]), [["ja", SITE], ["en", `${SITE}/en`], ["x-default", SITE]]);
      check(e, "/en og (page openGraph replaces the layout's: no image / site_name / type)", ["og:title", "og:url", "og:locale", "og:image", "og:site_name", "og:type"].map((k) => meta(en.text, k)?.[0] ?? null), [
        "ato de yomu — read it later app",
        `${SITE}/en`,
        "en_US",
        null,
        null,
        null,
      ]);
      check(e, "/en twitter (layout's)", ["twitter:card", "twitter:title", "twitter:image"].map((k) => meta(en.text, k)?.[0]), ["summary_large_image", "ato de yomu", `${SITE}/og-image.png`]);
      check(e, "/en manifest", links(en.text, "manifest").map((l) => l.href), ["/manifest.json"]);
      checkTrue(e, "/en Get Started", en.text.includes("Get Started"));

      if (!otherCookie) return skipped.push("T27 signed-in redirects (DEV_LOGIN off)");
      for (const path of ["/", "/en"]) {
        const s = await request(path, { cookie: otherCookie });
        check(e, `${path} signed in`, [s.status, s.headers.get("location")], [302, `/${pub.name}`]);
      }
    },
  },
  {
    id: "T28",
    title: "locale: no Accept-Language -> ja, first tag ja* -> ja, otherwise en; /en -> en",
    run: async (e) => {
      const variants = [
        [undefined, "ja"],
        ["ja", "ja"],
        ["ja-JP,en;q=0.8", "ja"],
        ["en-US,en;q=0.9", "en"],
        ["en;q=0.1,ja;q=0.9", "en"], // q values are ignored: only the first tag counts
        ["fr", "en"],
        ["", "ja"], // an empty header counts as missing (old: !acceptLanguage)
      ];
      for (const [al, want] of variants) {
        const headers = al === undefined ? {} : { "Accept-Language": al };
        const r = await request("/", { headers });
        check(e, `/ Accept-Language ${JSON.stringify(al)}`, htmlLang(r.text), want);
        const feed = await request(`/${pub.name}/rss`, { headers });
        check(e, `RSS title Accept-Language ${JSON.stringify(al)}`, feed.text.includes(want === "ja" ? "pubtestの未読 | あとで読む" : "pubtest's unreads | ato de yomu"), true);
      }
      if (!otherCookie) return skipped.push("T28 signed-in locale (DEV_LOGIN off)");
      const signedIn = await request(`/${pub.name}`, { cookie: otherCookie, headers: { "Accept-Language": "en-GB" } });
      check(e, "signed in, Accept-Language en-GB", htmlLang(signedIn.text), "en");
      checkTrue(e, "signed in: English UI", signedIn.text.includes("Add to unread") && signedIn.text.includes("Logout"));
    },
  },
  {
    id: "T29",
    title: "/robots.txt: same text as Next.js wrote for the old robots.ts",
    run: async (e) => {
      const r = await request("/robots.txt");
      check(e, "status", r.status, 200);
      check(e, "content-type", r.headers.get("content-type"), "text/plain");
      check(e, "body", r.text, golden["robots.txt"]);
    },
  },
  {
    id: "T30",
    title: "/sitemap.xml: /, /en and public + registered users only, Next.js format",
    run: async (e) => {
      const r = await request("/sitemap.xml");
      check(e, "status", r.status, 200);
      check(e, "content-type", r.headers.get("content-type"), "application/xml");
      const got = normalizeSitemapNow(r.text);
      const want = normalizeSitemapNow(golden["sitemap.xml"]);
      const header = (t) => t.slice(0, t.indexOf("<url>"));
      check(e, "header", header(got), header(want));
      checkTrue(e, "ends with </urlset>\\n", got.endsWith("</urlset>\n"));
      const gotBlocks = sitemapBlocks(got);
      const wantBlocks = sitemapBlocks(want);
      check(e, "/ and /en entries", gotBlocks.slice(0, 2), wantBlocks.slice(0, 2));
      checkTrue(e, "/ lastmod is an ISO date", /<lastmod>\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z<\/lastmod>/.test(r.text.split("</url>")[0]));
      const userBlock = wantBlocks.find((b) => b.includes(`/${pub.name}</loc>`));
      checkTrue(e, `entry for ${pub.name} (lastmod = User.updatedAt)`, userBlock && gotBlocks.includes(userBlock));
      checkTrue(e, "private user left out", !r.text.includes(`/${priv.name}</loc>`));
      checkTrue(e, "unregistered user left out", !r.text.includes(`/${unreg.name}</loc>`));
    },
  },
  {
    id: "T31",
    title: "GET /api/users/{userName}/pages: shape, paging, private -> 404 unless the owner",
    run: async (e) => {
      const get = async (q, cookie) => {
        const r = await request(`/api/users${q}`, { cookie });
        let json = null;
        try {
          json = JSON.parse(r.text);
        } catch {}
        return { ...r, json };
      };
      const first = await get(`/${pub.name}/pages?read=0&page=1&perPage=20`);
      check(e, "status", first.status, 200);
      check(e, "content-type", first.headers.get("content-type"), "application/json");
      check(e, "keys", Object.keys(first.json ?? {}), ["pages", "totalCount"]);
      check(e, "page keys", Object.keys(first.json?.pages?.[0] ?? {}), ["id", "userId", "url", "title", "description", "image", "readAt", "createdAt"]);
      check(e, "page 1 ids", first.json?.pages?.map((p) => p.id), orderedIds(pub.id, false).slice(0, 20));
      check(e, "totalCount", first.json?.totalCount, 25);
      check(e, "createdAt format", first.json?.pages?.[0]?.createdAt, "2024-01-15T09:30:30.123Z");
      check(e, "page 2", (await get(`/${pub.name}/pages?read=0&page=2&perPage=20`)).json?.pages?.map((p) => p.id), orderedIds(pub.id, false).slice(20));
      check(e, "perPage missing -> 1", (await get(`/${pub.name}/pages`)).json?.pages?.length, 1);
      check(e, "perPage=0 -> 1", (await get(`/${pub.name}/pages?perPage=0`)).json?.pages?.length, 1);
      check(e, "perPage=101 -> all 25 (clamped to 100)", (await get(`/${pub.name}/pages?perPage=101`)).json?.pages?.length, 25);
      const read = await get(`/${pub.name}/pages?read=1&perPage=20`);
      check(e, "read=1 ids", read.json?.pages?.map((p) => p.id), orderedIds(pub.id, true));
      check(e, "read=1 readAt", read.json?.pages?.[0]?.readAt, "2024-01-15T09:30:50.123Z");
      check(e, "private, signed out", (await get(`/${priv.name}/pages`)).status, 404);
      check(e, "unknown user", (await get(`/pubtest-nobody/pages`)).status, 404);
      if (!ownerCookie || !otherCookie) return skipped.push("T31 owner checks (DEV_LOGIN off)");
      check(e, "private, another user", (await get(`/${priv.name}/pages`, otherCookie)).status, 404);
      check(e, "private, owner", (await get(`/${priv.name}/pages?perPage=20`, ownerCookie)).json?.totalCount, 1);
    },
  },
  {
    id: "T32",
    title: "static files at the old paths, same bytes as public/",
    run: async (e) => {
      const files = [
        ["/manifest.json", "application/json"],
        ["/manifest-ja.json", "application/json"],
        ["/sw.js", "text/javascript"],
        ["/favicon.ico", null],
        ["/favicon.svg", "image/svg+xml"],
        ["/apple-touch-icon.png", "image/png"],
        ["/icon-192.png", "image/png"],
        ["/og-image.png", "image/png"],
        ["/og-image-ja.png", "image/png"],
        ["/example_page.png", "image/png"],
        ["/atodeyomu.alfredworkflow", null],
        ["/privacy_policy.html", "text/html"],
      ];
      for (const [path, type] of files) {
        const r = await request(path);
        check(e, `${path} status`, r.status, 200);
        const local = readFileSync(new URL(`../../public${path}`, import.meta.url));
        checkTrue(e, `${path} same bytes as public${path}`, Buffer.compare(local, r.buf) === 0);
        if (type) checkTrue(e, `${path} content-type ${r.headers.get("content-type")} starts with ${type}`, r.headers.get("content-type")?.startsWith(type));
      }
      const manifest = JSON.parse((await request("/manifest-ja.json")).text);
      check(e, "manifest-ja share_target", manifest.share_target?.action, "/api/pages");
    },
  },
  {
    id: "W1",
    title: "(rebuild) /welcome: noindex, reserved names rejected case-insensitively, valid name accepted",
    run: async (e) => {
      const email = `pubtest-welcome-${Date.now()}@example.test`;
      const cookie = await devLogin(email);
      if (!cookie) return skipped.push("W1 (DEV_LOGIN off)");
      const page = await request("/welcome", { cookie });
      check(e, "GET status", page.status, 200);
      check(e, "robots", meta(page.text, "robots"), ["noindex, nofollow"]);
      const post = (name, headers = {}) =>
        request("/welcome", {
          method: "POST",
          cookie,
          headers: { Origin: app, "Content-Type": "application/x-www-form-urlencoded", ...headers },
          body: new URLSearchParams({ name }).toString(),
        });
      for (const name of ["welcome", "en", "API", "Login", "privacy_policy", "rss", "Styles"]) {
        const r = await post(name);
        checkTrue(e, `${name} rejected (${r.status})`, r.status === 200 && r.text.includes("このユーザー名は使えません。"));
      }
      const enMsg = await post("dev", { "Accept-Language": "en" });
      checkTrue(e, "English message", enMsg.text.includes("This name is not available."));
      const bad = await post("a.b");
      checkTrue(e, "invalid characters (old English-only message)", bad.text.includes("Invalid character in user name. Use [a-zA-Z0-9_-]."));
      const ok = await post(`pt${Date.now() % 1_000_000}`);
      check(e, "valid name -> redirect", ok.status, 302);
    },
  },
  {
    id: "W2",
    title: "(rebuild) CSRF: cross-origin POST /welcome and POST /logout are refused (403)",
    run: async (e) => {
      const cookie = await devLogin(`pubtest-csrf-${Date.now()}@example.test`);
      if (!cookie) return skipped.push("W2 (DEV_LOGIN off)");
      const form = { "Content-Type": "application/x-www-form-urlencoded" };
      const body = new URLSearchParams({ name: `pt${Date.now() % 1_000_000}` }).toString();
      check(e, "welcome, foreign Origin", (await request("/welcome", { method: "POST", cookie, body, headers: { ...form, Origin: "https://evil.example" } })).status, 403);
      check(e, "welcome, no Origin", (await request("/welcome", { method: "POST", cookie, body, headers: form })).status, 403);
      check(e, "welcome, Sec-Fetch-Site cross-site", (await request("/welcome", { method: "POST", cookie, body, headers: { ...form, "Sec-Fetch-Site": "cross-site" } })).status, 403);
      check(e, "logout, foreign Origin", (await request("/logout", { method: "POST", cookie, headers: { ...form, Origin: "https://evil.example" } })).status, 403);
      check(e, "still signed in after the refused logout", (await request("/", { cookie })).headers.get("location"), "/welcome");
      const out = await request("/logout", { method: "POST", cookie, headers: { ...form, Origin: app } });
      check(e, "logout, same origin", [out.status, out.headers.get("location")], [302, "/"]);
    },
  },
  {
    id: "W3",
    title: "(rebuild) reserved paths are not shadowed by /{userName}",
    run: async (e) => {
      check(e, "/welcome signed out", (await request("/welcome")).status, 404);
      check(e, "/en", (await request("/en")).status, 200);
      check(e, "/robots.txt", (await request("/robots.txt")).headers.get("content-type"), "text/plain");
    },
  },
];

// ---------- main ----------

seed();
otherCookie = await devLogin(pub.email);
ownerCookie = await devLogin(priv.email);

let pass = 0;
let fail = 0;
for (const c of cases) {
  const errors = [];
  try {
    await c.run(errors);
  } catch (error) {
    errors.push(`exception: ${error?.stack ?? error}`);
  }
  if (errors.length) {
    fail++;
    console.log(`FAIL ${c.id} ${c.title}\n${errors.map((x) => `    - ${x}`).join("\n")}`);
  } else {
    pass++;
    console.log(`ok   ${c.id} ${c.title}`);
  }
}
if (skipped.length) console.log(`\nskipped (start the dev server with --var DEV_LOGIN:1):\n${skipped.map((s) => `  - ${s}`).join("\n")}`);
console.log(`\n${pass} passed, ${fail} failed (${cases.length} cases, app=${app})`);
process.exitCode = fail ? 1 : 0;
