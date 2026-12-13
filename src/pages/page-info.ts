// Fetch a web page and extract title / description / image (port of the old src/lib/PageInfo.ts
// on main, which used happy-dom; here the HTML is parsed with HTMLRewriter).
//
// Fetching (same as the old code):
// - redirect: "manual", followed by hand up to 20 requests in total. Location is resolved against the
//   current URL. A 3xx without Location, or still redirecting after 20 requests, is a failure.
// - The Cookie header of the next request is the previous 3xx response's Set-Cookie lines (whole lines,
//   attributes included) joined with "; ". It is replaced on every 3xx, not accumulated. Empty at first.
// - The final non-3xx response is used whatever its status (a 404 page's title is saved). An empty body
//   is a failure. The body is decoded as UTF-8 regardless of charset (old: `res.text()`).
// - No timeout, size limit or URL / private-address checks: none in the old code, and decision 7
//   is not to add them during the migration.
// - The saved URL is the final URL after redirects (fragment kept as given).
//
// Extraction (matches what happy-dom 15 does with `document.write(html)`; checked by test/pageinfo):
// - happy-dom's document.head is the first <head> element, and only when the markup has an <html>
//   element. Without <html>, everything goes to <body> and the head lookups find nothing. A <head>
//   without </head> stays open until the document ends (happy-dom does not close it at <body>).
// - title: text of the first <title> in head (entities decoded, not trimmed; empty stays ""), else
//   meta[property="og:title"] in head.
// - description: meta[name="description"] in head, else meta[property="og:description"] in head.
//   The first matching <meta> wins even if it has no content (then the fallback is used).
// - image: meta[property="og:image"] in head, else the first link[rel="icon"] anywhere in the document;
//   both resolved against the final URL. An empty / missing href gives null. data: URLs are kept as
//   resolved by `new URL()` (e.g. "data:," stays "data:,"). An unparsable URL is a failure (old: throws).
//
// - favicon (new, not in the old code): the first <link> anywhere in the document whose rel contains the
//   token "icon" (case-insensitive token match, so "shortcut icon" counts) and whose href is non-empty
//   and does not start with "data:", resolved against the final URL. If there is none (or the href
//   cannot be resolved), `new URL("/favicon.ico", finalUrl).href`. `image` is unaffected by this.
//
// Known differences from the old code (test/pageinfo/compare.mjs lists them):
// - Unquoted attribute values: happy-dom 15 cut them at the first character outside
//   [A-Za-z0-9-_:.$@?{}/]; HTMLRewriter keeps the whole value as the HTML spec says. example.com's
//   `<link rel=icon href=data:,>` was saved as "data:" and is now "data:," (C-14b); minified pages with
//   `content=https://...?w=100` lost everything after "=".
// - Tags inside <title>: happy-dom parsed them as elements (textContent drops them); HTMLRewriter
//   treats <title> as RCDATA (spec), so "<b>" stays in the text.
// - The first request has no Cookie header (Workers' fetch drops a header with an empty value; the old
//   code sent "Cookie: "). Later hops send the same Cookie values.
// - Attribute values are matched case-sensitively, like happy-dom (rel="ICON" does not match). The
//   selectors use the `s` flag because HTMLRewriter otherwise matches some attributes (e.g. rel)
//   case-insensitively, as the HTML spec says for selectors.
// - HTMLRewriter's getAttribute and text chunks are not entity-decoded. They are decoded here with
//   the `entities` package (the same library and version happy-dom 15 uses): attribute mode for
//   attributes, text mode for <title>. Both follow the WHATWG named / numeric character reference rules.
//
// CPU (Workers Free, 10 ms): parsing stops as soon as the result can no longer change: after </head>
// once the image is decided (og:image or a link[rel=icon] seen) and a favicon link has been found.
// Pages without them still need the whole body scanned (the links may be in <body>). No size limit (see decision 7).
import { decodeHTML, decodeHTMLAttribute } from "entities/lib/decode.js";

export type PageInfo = {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  favicon: string;
};

export class PageInfoError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PageInfoError";
  }
}

const REDIRECT_LIMIT = 20;
const REQUEST_HEADERS = {
  Accept: "text/html",
  "Accept-Language": "ja,en;q=0.8",
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

type Fetched = { finalUrl: string; body: ReadableStream<Uint8Array> | null };

const fetchFollowingRedirects = async (url: string): Promise<Fetched> => {
  let nextUrl = url;
  let cookies: string[] = [];
  for (let i = 0; i < REDIRECT_LIMIT; i++) {
    const res = await fetch(nextUrl, {
      headers: { ...REQUEST_HEADERS, Cookie: cookies.join("; ") },
      redirect: "manual", // To follow redirects with cookies
    });
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel();
      const location = res.headers.get("location");
      if (!location) break;
      nextUrl = new URL(location, nextUrl).href;
      cookies = res.headers.getSetCookie();
    } else {
      return { finalUrl: nextUrl, body: res.body };
    }
  }
  throw new PageInfoError("Failed to fetch HTML");
};

// Resolve like the old `absoluteIconImageUrl`: empty / missing -> null; invalid -> throws.
const absolute = (value: string | null | undefined, base: string): string | null => {
  if (!value) return null;
  return new URL(value, base).href;
};

const attr = (el: Element, name: string): string | null => {
  const raw = el.getAttribute(name);
  return raw === null ? null : decodeHTMLAttribute(raw);
};

type Extracted = {
  title: string | null;
  description: string | null;
  image: string | null;
  favicon: string;
};

// Parse the (UTF-8 decoded) body. Returns null when the body is empty (old: `if (!html) throw`).
const extract = async (body: ReadableStream<Uint8Array> | null, finalUrl: string): Promise<Extracted | null> => {
  if (!body) return null;

  let decodedLength = 0;
  // Same decoding as `res.text()`: UTF-8, invalid bytes -> U+FFFD, a leading BOM removed.
  const utf8 = body
    .pipeThrough(new TextDecoderStream("utf-8"))
    .pipeThrough(
      new TransformStream<string, string>({
        transform(chunk, controller) {
          decodedLength += chunk.length;
          controller.enqueue(chunk);
        },
      }),
    )
    .pipeThrough(new TextEncoderStream());

  // undefined = no matching element seen yet; null = seen, but no value.
  let seenHtml = false;
  let headState: "none" | "open" | "closed" = "none";
  let titleText: string | undefined;
  let titleBuffer: string | null = null; // non-null while inside the first <title> in head
  let metaDescription: string | null | undefined;
  let ogTitle: string | null | undefined;
  let ogDescription: string | null | undefined;
  let ogImage: string | null | undefined;
  let iconHref: string | null | undefined;
  let faviconHref: string | undefined; // first usable icon link (not data:, non-empty)

  const inHead = () => headState === "open";
  const headMeta = (set: (value: string | null) => void, isSet: () => boolean) => ({
    element(el: Element) {
      if (inHead() && !isSet()) set(attr(el, "content"));
    },
  });

  const rewriter = new HTMLRewriter()
    .on("html", {
      element() {
        seenHtml = true;
      },
    })
    .on("head", {
      element(el) {
        if (headState !== "none") return;
        headState = "open";
        el.onEndTag(() => {
          headState = "closed";
        });
      },
    })
    .on("title", {
      element(el) {
        if (!inHead() || titleText !== undefined || titleBuffer !== null) return;
        titleBuffer = "";
        el.onEndTag(() => {
          titleText = decodeHTML(titleBuffer ?? "");
          titleBuffer = null;
        });
      },
      text(chunk) {
        if (titleBuffer !== null) titleBuffer += chunk.text;
      },
    })
    .on(
      'meta[name="description" s]',
      headMeta((v) => (metaDescription = v), () => metaDescription !== undefined),
    )
    .on(
      'meta[property="og:title" s]',
      headMeta((v) => (ogTitle = v), () => ogTitle !== undefined),
    )
    .on(
      'meta[property="og:description" s]',
      headMeta((v) => (ogDescription = v), () => ogDescription !== undefined),
    )
    .on(
      'meta[property="og:image" s]',
      headMeta((v) => (ogImage = v), () => ogImage !== undefined),
    )
    .on('link[rel="icon" s]', {
      element(el) {
        if (iconHref === undefined) iconHref = attr(el, "href");
      },
    })
    .on('link[rel~="icon" i]', {
      element(el) {
        if (faviconHref !== undefined) return;
        const href = attr(el, "href")?.trim();
        if (href && !/^data:/i.test(href)) faviconHref = href;
      },
    });

  // HTMLRewriter works on a Response; label the stream as UTF-8 since it already is.
  const transformed = rewriter.transform(new Response(utf8, { headers: { "Content-Type": "text/html; charset=utf-8" } }));
  const reader = transformed.body!.getReader();
  // Nothing after </head> can change the result once the image is decided (og:image wins over the
  // icon, and only the first link[rel=icon] counts) and the first usable favicon link is known.
  const settled = () => headState === "closed" && (ogImage != null || iconHref !== undefined) && faviconHref !== undefined;
  for (;;) {
    const { done } = await reader.read();
    if (done) break;
    if (settled()) {
      await reader.cancel();
      break;
    }
  }

  if (decodedLength === 0) return null;
  // A <title> left open runs to the end of the document.
  if (titleBuffer !== null && titleText === undefined) titleText = decodeHTML(titleBuffer);

  // Without an <html> element happy-dom puts everything in <body>: the head lookups find nothing.
  const head = seenHtml
    ? { titleText, metaDescription, ogTitle, ogDescription, ogImage }
    : { titleText: undefined, metaDescription: undefined, ogTitle: undefined, ogDescription: undefined, ogImage: undefined };

  // Old order: the icon URL is resolved first, so an unparsable icon href fails even with og:image.
  const icon = absolute(iconHref, finalUrl);
  let favicon: string;
  try {
    favicon = new URL(faviconHref ?? "/favicon.ico", finalUrl).href;
  } catch {
    favicon = new URL("/favicon.ico", finalUrl).href;
  }
  return {
    favicon,
    title: head.titleText ?? head.ogTitle ?? null,
    description: head.metaDescription ?? head.ogDescription ?? null,
    image: absolute(head.ogImage, finalUrl) ?? icon,
  };
};

export const fetchPageInfo = async (url: string): Promise<PageInfo> => {
  try {
    const { finalUrl, body } = await fetchFollowingRedirects(url);
    const extracted = await extract(body, finalUrl);
    if (!extracted) throw new PageInfoError("Failed to fetch HTML");
    return { url: finalUrl, ...extracted };
  } catch (error) {
    if (error instanceof PageInfoError) throw error;
    throw new PageInfoError(`Failed to fetch page info: ${String(error)}`, { cause: error });
  }
};
