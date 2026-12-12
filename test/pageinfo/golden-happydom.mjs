// Golden: run the OLD PageInfo (src/lib/PageInfo.ts on main, happy-dom 15) against the fixture server
// and write test/pageinfo/golden.json.
//
// Needs a checkout of the old app with node_modules installed (happy-dom is not a dependency here):
//   OLD_REPO=/path/to/old/checkout node test/pageinfo/golden-happydom.mjs [fixtureBase]
// fixtureBase defaults to http://127.0.0.1:8790 (start server.mjs first).
import { writeFileSync } from "node:fs";
import path from "node:path";

import { cases } from "./cases.mjs";

const oldRepo = process.env.OLD_REPO;
if (!oldRepo) throw new Error("Set OLD_REPO to the old app checkout (with node_modules)");
const { Window } = await import(path.join(oldRepo, "node_modules/happy-dom/lib/index.js"));
const base = process.argv[2] ?? "http://127.0.0.1:8790";

// ---- Copied from main:src/lib/PageInfo.ts (types removed). Keep it identical. ----
const PageInfo = {
  fetch: async (url) => {
    let nextUrl = url;
    let html = null;
    let cookies = [];
    const redirectLimit = 20;
    for (let redirectCount = 0; redirectCount < redirectLimit; redirectCount++) {
      const res = await fetch(nextUrl, {
        headers: {
          Accept: "text/html",
          "Accept-Language": "ja,en;q=0.8",
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          Cookie: cookies.join("; "),
        },
        redirect: "manual", // To follow redirects with cookies
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) {
          break;
        }
        nextUrl = new URL(location, nextUrl).href;
        cookies = res.headers.getSetCookie();
      } else {
        html = await res.text();
        break;
      }
    }
    if (!html) {
      throw new Error("Failed to fetch HTML");
    }

    const finalUrl = nextUrl;

    const happyDOMWindow = new Window({
      url: finalUrl,
      settings: {
        disableComputedStyleRendering: true,
        disableCSSFileLoading: true,
        disableJavaScriptEvaluation: true,
        disableJavaScriptFileLoading: true,
      },
    });
    happyDOMWindow.document.write(html);

    const getMetaContent = (key, value) =>
      happyDOMWindow.document.head.querySelector(`meta[${key}="${value}"]`)?.getAttribute("content") ?? null;

    const title =
      happyDOMWindow.document.head.querySelector("title")?.textContent ?? getMetaContent("property", "og:title");
    const description = getMetaContent("name", "description") ?? getMetaContent("property", "og:description");

    const absoluteIconImageUrl = (baseUrl, targetUrl) => {
      if (!targetUrl) return null;
      return new URL(targetUrl, baseUrl).href;
    };

    const linkIcon = absoluteIconImageUrl(
      finalUrl,
      happyDOMWindow.document.querySelector('link[rel="icon"]')?.getAttribute("href"),
    );
    const image = absoluteIconImageUrl(finalUrl, getMetaContent("property", "og:image")) ?? linkIcon;

    await happyDOMWindow.happyDOM.close();

    return { url: finalUrl, title, description, image };
  },
};
// ---- end of copy ----

const unbase = (v) => (typeof v === "string" ? v.split(base).join("{base}") : v);
const result = {};
for (const input of cases) {
  const url = input.replace("{base}", base);
  try {
    const info = await PageInfo.fetch(url);
    result[input] = { ok: true, value: Object.fromEntries(Object.entries(info).map(([k, v]) => [k, unbase(v)])) };
  } catch (e) {
    result[input] = { ok: false };
  }
}
const out = new URL("./golden.json", import.meta.url);
writeFileSync(out, JSON.stringify(result, null, 2) + "\n");
console.log(`wrote ${Object.keys(result).length} cases to ${out.pathname}`);
