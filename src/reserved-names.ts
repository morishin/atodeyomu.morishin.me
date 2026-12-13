// Usernames that cannot be used, because /{name} would collide with a route or a static file.
//
// How the list is made (compared case-insensitively):
// 1. The old app's forbiddenNames (src/lib/auth/auth.config.ts on main): "welcome".
// 2. First path segments this app routes itself: /welcome, /dev, /api, /login, /logout, /en,
//    /robots.txt, /sitemap.xml, /images (profile pictures), /site (/site/sha), /mcp (MCP endpoint), /oauth (OAuth login and
//    consent pages for MCP clients, src/oauth.tsx), /.well-known (OAuth discovery, src/mcp/well-known.ts), plus "ja" (the other locale, kept free for a /ja URL) and "rss"
//    (/{name}/rss is the feed; a user called "rss" would make /rss/rss confusing).
// 3. Static Assets in public/ (served before the Worker): the directories styles/ and vendor/, and
//    the top-level files other than the dialog screenshots. Every file name has a ".", which the
//    character check already rejects; they are listed so the list documents the collisions.
//    "privacy_policy" is reserved too: with Static Assets' default html_handling it would be served
//    from privacy_policy.html (wrangler.jsonc sets html_handling "none", but keep the name free).
// 4. A few generic names kept free for future routes (settings, admin, ...).
//
// Keep this in sync when adding a top-level route or a file in public/.
const RESERVED = [
  // old forbiddenNames
  "welcome",
  // routes
  "dev",
  "api",
  "login",
  "logout",
  "en",
  "ja",
  "rss",
  "images",
  "site",
  "mcp",
  "oauth",
  ".well-known",
  "robots.txt",
  "sitemap.xml",
  // public/ directories and files
  "styles",
  "vendor",
  "manifest.json",
  "manifest-ja.json",
  "sw.js",
  "favicon.ico",
  "favicon.png",
  "favicon.svg",
  "apple-touch-icon.png",
  "icon-192.png",
  "og-image.png",
  "og-image-ja.png",
  "example_page.png",
  "privacy_policy",
  "privacy_policy.html",
  "atodeyomu.alfredworkflow",
  // future routes
  "signin",
  "signout",
  "settings",
  "admin",
  "about",
  "static",
  "assets",
];

const reserved = new Set(RESERVED.map((name) => name.toLowerCase()));

export const isReservedName = (name: string): boolean => reserved.has(name.toLowerCase());

// Characters allowed in a username (old /welcome check: /[^a-zA-Z0-9_-]/ is an error).
export const INVALID_NAME_CHAR = /[^a-zA-Z0-9_-]/;
