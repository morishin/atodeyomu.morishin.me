import { jsxRenderer } from "hono/jsx-renderer";

// Bump when public/styles/app.css changes so browsers don't keep a stale copy.
const CSS_VERSION = "1";
const HTMX_SRC = "/vendor/htmx-4.0.2.min.js";

declare module "hono" {
  interface ContextRenderer {
    (content: string | Promise<string>, props: { title: string; lang?: string; robots?: string }): Response | Promise<Response>;
  }
}

export const renderer = jsxRenderer(({ children, title, lang, robots }) => (
  <html lang={lang ?? "ja"}>
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <meta name="color-scheme" content="light dark" />
      <title>{title}</title>
      {robots ? <meta name="robots" content={robots} /> : null}
      <link rel="icon" href="/favicon.ico" sizes="any" />
      <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
      <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
      <link rel="stylesheet" href={`/styles/app.css?v=${CSS_VERSION}`} />
      <script src={HTMX_SRC} defer></script>
    </head>
    <body>
      <header class="site-header">
        <a class="site-title" href="/">
          ato de yomu
        </a>
      </header>
      <main class="container">{children}</main>
    </body>
  </html>
));
