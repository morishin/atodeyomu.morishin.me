// Local HTTP server with fixture pages for the PageInfo comparison test.
// Usage: node test/pageinfo/server.mjs [port]   (default 8790)
//
// Each case is a path. The same paths are fetched by the old implementation (happy-dom, golden)
// and by the new one (HTMLRewriter, through /dev/page-info), and the results are compared.
import http from "node:http";

const port = Number(process.argv[2] ?? 8790);

const html = (body, { status = 200, headers = {} } = {}) => ({ status, headers: { "Content-Type": "text/html; charset=utf-8", ...headers }, body });
const redirect = (location, { status = 302, cookies = [] } = {}) => ({
  status,
  headers: { ...(location === null ? {} : { Location: location }), ...(cookies.length ? { "Set-Cookie": cookies } : {}) },
  body: "",
});

// Shift_JIS bytes for "テスト" (served with a Shift_JIS charset; the old code decoded everything as UTF-8).
const sjisTitle = Buffer.from([0x83, 0x65, 0x83, 0x58, 0x83, 0x67]);

const routes = {
  "/basic": () =>
    html(`<!doctype html><html><head><meta charset="utf-8"><title>Basic page</title>
<meta name="description" content="A basic description">
<meta property="og:title" content="OG title"><meta property="og:description" content="OG description">
<meta property="og:image" content="/images/og.png">
<link rel="icon" href="/favicon.png"></head><body><p>hello</p></body></html>`),
  "/og-only": () =>
    html(`<html><head><meta property="og:title" content="Only OG title"><meta property="og:description" content="Only OG description">
<meta property="og:image" content="https://cdn.example.test/a.png"></head><body></body></html>`),
  "/empty-title": () => html(`<html><head><title></title><meta property="og:title" content="should not be used"></head><body></body></html>`),
  "/whitespace-title": () => html(`<html><head><title>
   Spaced   title
</title></head><body></body></html>`),
  "/multi-title": () => html(`<html><head><title>First</title><title>Second</title></head><body></body></html>`),
  "/entities-attr": () =>
    html(`<html><head><title>Entities in attributes</title>
<meta name="description" content="Tom &amp; Jerry &quot;quoted&quot; &#39;single&#x27; &lt;tag&gt; &copy; 2026 &nbsp;nbsp &notit; &amp=raw &ampx &#12354;&#x3042; &unknown; &#0; &#x110000;">
<meta property="og:image" content="/img?a=1&amp;b=2&copy=3&amp;c=&#x4e;"></head><body></body></html>`),
  "/entities-title": () => html(`<html><head><title>A &amp; B &lt;C&gt; &#12354; &copy2 &notit; &amp &quot;q&quot;</title></head><body></body></html>`),
  "/entities-og-title": () => html(`<html><head><meta property="og:title" content="OG &amp; title &#x1F600;"></head><body></body></html>`),
  "/data-icon": () => html(`<!doctype html><html><head><title>Data icon</title><link rel="icon" href="data:,"></head><body></body></html>`),
  // Same markup as https://example.com/ (unquoted). Old (happy-dom) saved "data:" here: its parser
  // cuts unquoted attribute values at characters outside [A-Za-z0-9-_:.$@?{}/] (C-14b).
  "/data-icon-unquoted": () => html(`<!doctype html><html lang="en"><head><title>Example Domain</title><link rel=icon href=data:,></head><body></body></html>`),
  "/og-image-unquoted-query": () => html(`<html><head><title>x</title><meta property=og:image content=https://cdn.example.test/a.png?w=100&h=50></head></html>`),
  "/data-icon-png": () =>
    html(`<html><head><title>Data icon png</title><link rel="icon" href="data:image/png;base64,iVBORw0KGgo="></head><body></body></html>`),
  "/shortcut-icon": () => html(`<html><head><title>Shortcut</title><link rel="shortcut icon" href="/s.ico"><link rel="apple-touch-icon" href="/a.png"></head><body></body></html>`),
  "/icon-in-body": () => html(`<html><head><title>Icon in body</title></head><body><p>x</p><link rel="icon" href="body-icon.png"></body></html>`),
  "/icon-empty-href": () => html(`<html><head><title>Empty href</title><link rel="icon" href=""><link rel="icon" href="/second.png"></head><body></body></html>`),
  "/icon-no-href": () => html(`<html><head><title>No href</title><link rel="icon"><link rel="icon" href="/second.png"></head><body></body></html>`),
  "/og-image-and-icon": () => html(`<html><head><title>Both</title><link rel="icon" href="/i.png"><meta property="og:image" content="//cdn.example.test/og.png"></head><body></body></html>`),
  "/og-in-body": () => html(`<html><head><title>OG in body</title></head><body><meta property="og:image" content="/body-og.png"><meta name="description" content="body description"></body></html>`),
  "/meta-uppercase": () => html(`<html><head><title>Upper</title><meta name="Description" content="upper"><meta property="og:description" content="og desc"></head><body></body></html>`),
  "/uppercase-tags": () => html(`<HTML><HEAD><TITLE>Upper tags</TITLE><META NAME="description" CONTENT="upper tag desc"><LINK REL="icon" HREF="/U.png"></HEAD><BODY></BODY></HTML>`),
  "/meta-no-content": () => html(`<html><head><title>No content</title><meta name="description"><meta name="description" content="second"><meta property="og:description" content="og fallback"></head><body></body></html>`),
  "/no-head": () => html(`<!doctype html><title>No head tag</title><meta name="description" content="implied head"><meta property="og:image" content="/nohead.png"><p>body text</p>`),
  "/no-html": () => html(`<title>Bare</title><meta name="description" content="bare desc">`),
  "/meta-after-head": () => html(`<html><head><title>After head</title></head><meta name="description" content="between head and body"><body></body></html>`),
  "/title-in-body": () => html(`<html><head></head><body><svg><title>svg title</title></svg><title>body title</title></body></html>`),
  "/title-after-body-content": () => html(`<html><head><meta charset="utf-8"></head><body><div>x</div></body></html><title>late</title>`),
  "/head-then-div": () => html(`<head><meta name="description" content="d1"></head><div>content</div><meta property="og:description" content="after div"><title>after div title</title>`),
  "/attr-unquoted": () => html(`<html><head><title>Unquoted</title><meta name=description content=unquoted&amp;value><link rel=icon href=/unq.png></head><body></body></html>`),
  "/attr-single-quote": () => html(`<html><head><title>Single</title><meta name='description' content='it&#39;s "fine"'></head><body></body></html>`),
  "/comment-head": () => html(`<html><head><!-- <title>commented</title> --><title>Real</title><script>var t = "<title>in script</title>";</script></head><body></body></html>`),
  "/title-in-script-only": () => html(`<html><head><script>document.title = "<title>x</title>"</script></head><body></body></html>`),
  "/og-image-invalid": () => html(`<html><head><title>Invalid og</title><meta property="og:image" content="http://["></head><body></body></html>`),
  "/no-title": () => html(`<html><head></head><body>no title</body></html>`),
  "/not-html": () => ({ status: 200, headers: { "Content-Type": "application/json" }, body: `{"title":"json"}` }),
  "/plain-text": () => ({ status: 200, headers: { "Content-Type": "text/plain" }, body: `just text <title>t</title>` }),
  "/sjis": () => ({ status: 200, headers: { "Content-Type": "text/html; charset=Shift_JIS" }, body: Buffer.concat([Buffer.from("<html><head><title>"), sjisTitle, Buffer.from("</title></head></html>")]) }),
  "/bom": () => ({ status: 200, headers: { "Content-Type": "text/html" }, body: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("<title>BOM page</title>")]) }),
  "/status-404": () => html(`<html><head><title>Not Found Page</title></head><body></body></html>`, { status: 404 }),
  "/status-500": () => html(`<html><head><title>Server Error Page</title></head><body></body></html>`, { status: 500 }),
  "/empty": () => ({ status: 200, headers: { "Content-Type": "text/html" }, body: "" }),
  "/whitespace-body": () => ({ status: 200, headers: { "Content-Type": "text/html" }, body: " " }),
  "/status-204": () => ({ status: 204, headers: {}, body: "" }),
  "/headers": (req) =>
    html(`<html><head><title>headers</title><meta name="description" content="${escapeAttr(
      JSON.stringify({ accept: req.headers.accept, lang: req.headers["accept-language"], ua: req.headers["user-agent"], cookie: req.headers.cookie ?? null }),
    )}"></head></html>`),
  // Redirect chain with cookies: each hop sets a cookie; the final page reports the Cookie header it got.
  // The Cookie header each hop received is carried in the query string, so it ends up in the final URL.
  "/cookie/1": (req) => redirect(`/cookie/2?h1=${encodeURIComponent(req.headers.cookie ?? "<none>")}`, { cookies: ["a=1; Path=/; HttpOnly"] }),
  "/cookie/2": (req, url) =>
    redirect(`/cookie/3?${url.searchParams}&h2=${encodeURIComponent(req.headers.cookie ?? "<none>")}`, { status: 301, cookies: ["b=2; Path=/cookie", "c=3; Max-Age=60"] }),
  "/cookie/3": (req, url) => redirect(`/cookie/4?${url.searchParams}&h3=${encodeURIComponent(req.headers.cookie ?? "<none>")}`, { status: 307 }),
  "/cookie/4": (req, url) => redirect(`/cookie/final?${url.searchParams}&h4=${encodeURIComponent(req.headers.cookie ?? "<none>")}`, { cookies: ["d=4"] }),
  "/cookie/final": (req) =>
    html(`<html><head><title>cookie final</title><meta name="description" content="${escapeAttr(String(req.headers.cookie))}"></head></html>`, { headers: { "Set-Cookie": "final=1" } }),
  "/head-no-close": () => html(`<html><head><title>T</title><body><meta name="description" content="in body after unclosed head"><link rel="icon" href="/x.png"></body></html>`),
  "/doctype-head-no-html": () => html(`<!doctype html><head><title>T</title></head><body></body>`),
  "/html-no-head": () => html(`<html><title>T</title><meta name="description" content="d"><body></body></html>`),
  "/comment-before-html": () => html(`<!-- c -->\n<html><head><title>T</title></head></html>`),
  "/element-before-html": () => html(`<meta name="description" content="before html"><html><head><title>T</title></head></html>`),
  "/nested-head-in-body": () => html(`<html><body><head><title>late head</title></head></body></html>`),
  "/two-heads": () => html(`<html><head></head><head><title>second</title></head></html>`),
  "/svg-title-in-head": () => html(`<html><head><svg><title>svg in head</title></svg><title>real</title></head></html>`),
  "/no-html-icon": () => html(`<title>x</title><link rel="icon" href="/i.png">`),
  "/after-html-close": () => html(`<html><head><title>T</title></head><body></body></html><link rel="icon" href="/after.png">`),
  "/title-with-tags": () => html(`<html><head><title>a <b>bold</b> &amp; c</title></head></html>`),
  "/upper-attr-value": () => html(`<html><head><title>x</title><meta property="OG:IMAGE" content="/u.png"><link rel="ICON" href="/upper.png"></head></html>`),
  "/redirect-relative/a/b": () => redirect("../c?x=1"),
  "/redirect-relative/c": () => html(`<title>relative target</title>`),
  "/redirect-absolute": () => redirect(`http://127.0.0.1:${port}/basic`, { status: 308 }),
  "/redirect-no-location": () => redirect(null),
  "/redirect-300": () => ({ status: 300, headers: { Location: "/basic" }, body: "" }),
  "/redirect-304": () => ({ status: 304, headers: {}, body: "" }),
  "/redirect-to-404": () => redirect("/status-404"),
  "/redirect-fragment": () => redirect("/basic#frag"),
  "/loop": () => redirect("/loop"),
  "/large-icon-at-end": () =>
    html(`<html><head><title>Large</title></head><body>${"<p>filler paragraph with some text</p>\n".repeat(50000)}<link rel="icon" href="/late.png"></body></html>`),
  "/large-og": () =>
    html(`<html><head><title>Large og</title><meta property="og:image" content="/og.png"></head><body>${"<div>filler</div>\n".repeat(100000)}</body></html>`),
};

// /hops/N: redirect N times, then a page. The old code makes at most 20 requests.
const hops = (req, n) => (n > 0 ? redirect(`/hops/${n - 1}`) : html(`<title>arrived</title>`));

function escapeAttr(s) {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  let r;
  const m = url.pathname.match(/^\/hops\/(\d+)$/);
  if (m) r = hops(req, Number(m[1]));
  else if (routes[url.pathname]) r = routes[url.pathname](req, url);
  else r = html(`<title>default 404</title>`, { status: 404 });
  res.writeHead(r.status, r.headers);
  res.end(r.body);
});
server.listen(port, "127.0.0.1", () => console.log(`fixture server on http://127.0.0.1:${port}`));
