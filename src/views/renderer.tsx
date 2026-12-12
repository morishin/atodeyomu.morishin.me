import { useRequestContext } from "hono/jsx-renderer";
import { jsxRenderer } from "hono/jsx-renderer";

import type { AppEnv } from "../env";
import { htmlLang } from "../i18n";
import type { HeadMeta } from "./meta";

// Bump when public/styles/app.css changes so browsers don't keep a stale copy.
const CSS_VERSION = "19";
const HTMX_SRC = "/vendor/htmx-4.0.2.min.js";

// Old RegisterWorker (rendered from the root layout on every page): register /sw.js (scope "/").
// The only inline script of the app; public/sw.js itself does nothing (no cache, no offline).
const REGISTER_SW = `if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js");`;

// Progressive enhancement, no page depends on it: the copy buttons (CopyButton in src/views/ui.tsx) copy
// the read-only field they name, and the "..." menu popover is closed explicitly when one of its items is chosen (an item that opens a dialog would otherwise leave it stacked under the dialog; outside click and Esc are the popover's own).
const COPY_SCRIPT = `document.addEventListener("click",function(e){var t=e.target;if(!t.closest)return;var b=t.closest("[data-copy]");if(b){var i=document.getElementById(b.getAttribute("data-copy"));if(i&&navigator.clipboard){navigator.clipboard.writeText(i.value).then(function(){b.setAttribute("data-copied","");setTimeout(function(){b.removeAttribute("data-copied")},1500)})}return}var m=t.closest(".menu-list a, .menu-list button");if(m){var d=m.closest("[popover]");if(d&&d.hidePopover)d.hidePopover()}});`;

// Edit Profile dialog: a Save button (data-save) is disabled until the field of its form (data-initial) differs
// from its initial value (a file input's initial value is empty); a picked picture shows in the dialog
// at once (#profile-preview over #profile-avatar) and its name replaces the "no file" text.
const PROFILE_SCRIPT = `(function(){var url;function sync(f){var i=f.querySelector("[data-initial]"),b=f.querySelector("[data-save]");if(i&&b)b.disabled=i.value===i.getAttribute("data-initial")}document.querySelectorAll("form").forEach(function(f){if(f.querySelector("[data-initial]")){sync(f);f.addEventListener("input",function(){sync(f)});f.addEventListener("change",function(){sync(f)})}});document.addEventListener("change",function(e){var i=e.target;if(!i.matches||!i.matches("input[data-preview]"))return;var f=i.files&&i.files[0],a=document.getElementById("profile-avatar"),p=document.getElementById("profile-preview"),n=i.parentNode.querySelector(".file-name");if(n)n.textContent=f?f.name:n.getAttribute("data-empty");if(url)URL.revokeObjectURL(url);url=f?URL.createObjectURL(f):null;if(p&&a){if(f)p.src=url;p.style.display=f?"":"none";a.style.display=f?"none":""}})})();`;

declare module "hono" {
  interface ContextRenderer {
    (content: string | Promise<string>, props: { meta: HeadMeta; jsonLd?: unknown[] }): Response | Promise<Response>;
  }
}

// JSON inside <script type="application/ld+json">: escape "<" so the text can never close the tag.
const jsonForScript = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");

const Head = ({ meta }: { meta: HeadMeta }) => (
  <>
    <title>{meta.title}</title>
    {meta.description ? <meta name="description" content={meta.description} /> : null}
    {meta.applicationName ? <meta name="application-name" content={meta.applicationName} /> : null}
    {meta.author ? <meta name="author" content={meta.author} /> : null}
    {meta.manifest ? <link rel="manifest" href={meta.manifest} /> : null}
    {meta.keywords ? <meta name="keywords" content={meta.keywords.join(",")} /> : null}
    {meta.creator ? <meta name="creator" content={meta.creator} /> : null}
    {meta.publisher ? <meta name="publisher" content={meta.publisher} /> : null}
    {meta.robots ? <meta name="robots" content={meta.robots} /> : null}
    {meta.googlebot ? <meta name="googlebot" content={meta.googlebot} /> : null}
    {meta.canonical ? <link rel="canonical" href={meta.canonical} /> : null}
    {meta.languages
      ? Object.entries(meta.languages).map(([lang, href]) => <link rel="alternate" hreflang={lang} href={href} />)
      : null}
    {meta.rss ? <link rel="alternate" type="application/rss+xml" title={meta.rss.title} href={meta.rss.href} /> : null}
    {meta.og?.title ? <meta property="og:title" content={meta.og.title} /> : null}
    {meta.og?.description ? <meta property="og:description" content={meta.og.description} /> : null}
    {meta.og?.url ? <meta property="og:url" content={meta.og.url} /> : null}
    {meta.og?.siteName ? <meta property="og:site_name" content={meta.og.siteName} /> : null}
    {meta.og?.locale ? <meta property="og:locale" content={meta.og.locale} /> : null}
    {meta.og?.image ? <meta property="og:image" content={meta.og.image.url} /> : null}
    {meta.og?.image?.width ? <meta property="og:image:width" content={String(meta.og.image.width)} /> : null}
    {meta.og?.image?.height ? <meta property="og:image:height" content={String(meta.og.image.height)} /> : null}
    {meta.og?.image?.alt ? <meta property="og:image:alt" content={meta.og.image.alt} /> : null}
    {meta.og?.type ? <meta property="og:type" content={meta.og.type} /> : null}
    {meta.twitter ? <meta name="twitter:card" content={meta.twitter.card} /> : null}
    {meta.twitter?.title ? <meta name="twitter:title" content={meta.twitter.title} /> : null}
    {meta.twitter?.description ? <meta name="twitter:description" content={meta.twitter.description} /> : null}
    {meta.twitter?.image ? <meta name="twitter:image" content={meta.twitter.image} /> : null}
  </>
);

export const renderer = jsxRenderer(({ children, meta, jsonLd }) => {
  const c = useRequestContext<AppEnv>();
  // Set by the session middleware in app.tsx; "ja" is the old default when nothing else applies.
  const locale = c.var.locale ?? "ja";
  return (
    <html lang={htmlLang(locale)}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        <Head meta={meta} />
        <link rel="icon" href="/favicon.ico" sizes="any" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="stylesheet" href={`/styles/app.css?v=${CSS_VERSION}`} />
        {/* htmx swaps run inside document.startViewTransition (old list refresh did the same). */}
        <meta name="htmx-config" content='{"transitions":true}' />
        <script src={HTMX_SRC} defer></script>
        {(jsonLd ?? []).map((data) => (
          <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonForScript(data) }}></script>
        ))}
      </head>
      <body>
        <main class="container">{children}</main>
        <script dangerouslySetInnerHTML={{ __html: REGISTER_SW }}></script>
        <script dangerouslySetInnerHTML={{ __html: COPY_SCRIPT }}></script>
        <script dangerouslySetInnerHTML={{ __html: PROFILE_SCRIPT }}></script>
        {/* Cloudflare Web Analytics (decision 9; old: Vercel Analytics + Speed Insights). Only when the
            site token is configured (CF_WEB_ANALYTICS_TOKEN, see src/env.ts). */}
        {c.env?.CF_WEB_ANALYTICS_TOKEN ? (
          <script
            defer
            src="https://static.cloudflareinsights.com/beacon.min.js"
            data-cf-beacon={JSON.stringify({ token: c.env.CF_WEB_ANALYTICS_TOKEN })}
          ></script>
        ) : null}
      </body>
    </html>
  );
});
