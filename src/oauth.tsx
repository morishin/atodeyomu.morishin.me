// Login and consent pages of the OAuth 2.1 authorization server (Better Auth `mcp()` plugin, src/auth.ts)
// for MCP clients. Server rendered, no client JS.
//
// Flow: the client sends the user to /api/auth/oauth2/authorize (PKCE S256, resource indicator).
//   - no session  -> 302 /oauth/login?<signed authorize query>   (loginPage)
//   - needs consent -> 302 /oauth/consent?<signed authorize query> (consentPage)
// The signed query (`sig`, `ba_param`, and the parameters named by `ba_param`) is carried through the
// pages as the `oauth_query` value. The login page posts it to POST /login (src/app.tsx), which passes
// it to Better Auth's sign-in/social: once Google sign-in has created the session, the plugin resumes the
// authorization request on its own (it redirects to consent, or straight back to the client).
// The consent page posts it to POST /oauth/consent -> auth.api.oauth2Consent, then redirects to the URL
// the plugin returns (the client's redirect_uri with `code`, or `error=access_denied`).
import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { Hono } from "hono";
import type { Context } from "hono";
import { csrf } from "hono/csrf";

import type { AppEnv } from "./env";
import { t } from "./i18n";
import type { Locale, StringKey } from "./i18n";
import { noindexMeta } from "./views/meta";

export const oauth = new Hono<AppEnv>();

oauth.use("*", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
});

// Same selection as the oauth-provider client (buildSignedOAuthQuery): `sig`, `ba_param` and the
// parameters named by the `ba_param` values. Page parameters of our own are dropped.
export const signedOAuthQuery = (search: string): string | null => {
  const params = new URLSearchParams(search);
  if (!params.has("sig")) return null;
  const names = params.getAll("ba_param");
  if (names.length === 0) return null;
  const signed = new URLSearchParams();
  for (const [key, value] of params) if (key === "sig" || key === "ba_param" || names.includes(key)) signed.append(key, value);
  return signed.toString();
};

const verifiedQuery = async (c: Context<AppEnv>, query: string | null): Promise<URLSearchParams | null> => {
  if (!query) return null;
  const { secret } = await c.var.auth.$context;
  return (await verifyOAuthQueryParams(query, secret)) ? new URLSearchParams(query) : null;
};

const SCOPE_LABELS: Record<string, StringKey> = {
  read: "Read (list pages)",
  write: "Write (add pages, mark read)",
  offline_access: "Stay connected without signing in again",
};

const hostOf = (value: string | null | undefined): string | null => {
  if (!value) return null;
  try {
    const url = new URL(value);
    // Private-use schemes (native apps) have no host: show the whole URI.
    return url.host || value;
  } catch {
    return null;
  }
};

const invalid = (c: Context<AppEnv>, message: StringKey) => {
  c.status(400);
  return c.render(
    <section class="card">
      <h1>{t("Connect an app", c.var.locale)}</h1>
      <p>{t(message, c.var.locale)}</p>
    </section>,
    { meta: noindexMeta(c.var.locale, "Connect an app") },
  );
};

// loginPage: Google sign-in that resumes the authorization request.
oauth.get("/login", async (c) => {
  const locale: Locale = c.var.locale;
  const query = signedOAuthQuery(new URL(c.req.url).search);
  if (!(await verifiedQuery(c, query))) return invalid(c, "This authorization request is invalid or has expired. Please start again from the app.");
  return c.render(
    <section class="card">
      <h1>{t("Connect an app", locale)}</h1>
      <p>{t("Sign in with Google to connect an app to your list.", locale)}</p>
      <form method="post" action="/login">
        <input type="hidden" name="oauth_query" value={query ?? ""} />
        <button type="submit" class="button button-primary button-large">
          {t("Sign in with Google", locale)}
        </button>
      </form>
    </section>,
    { meta: noindexMeta(locale, "Connect an app") },
  );
});

// consentPage: show who asks for what, then Allow / Deny.
oauth.get("/consent", async (c) => {
  const locale: Locale = c.var.locale;
  const search = new URL(c.req.url).search;
  const query = signedOAuthQuery(search);
  const params = await verifiedQuery(c, query);
  if (!params || !query) return invalid(c, "This authorization request is invalid or has expired. Please start again from the app.");
  // The plugin only sends signed-in users here; without a session go through login again.
  if (!c.var.session) return c.redirect(`/oauth/login?${query}`, 302);

  const clientId = params.get("client_id") ?? "";
  let clientName: string | null = null;
  try {
    const client = await c.var.auth.api.getOAuthClientPublic({ query: { client_id: clientId }, headers: c.req.raw.headers });
    clientName = client.client_name ?? null;
  } catch {
    return invalid(c, "This authorization request is invalid or has expired. Please start again from the app.");
  }
  const clientHost = clientId.startsWith("https://") ? hostOf(clientId) : null;
  const redirectHost = hostOf(params.get("redirect_uri"));
  const requested = (params.get("scope") ?? "").split(" ").filter((s) => s in SCOPE_LABELS);
  const name = clientName ?? clientHost ?? clientId;

  return c.render(
    <section class="card">
      <h1>{t("Allow access?", locale)}</h1>
      <p>{t("{{client}} is requesting access to your list.", locale, { client: name })}</p>
      <p class="muted">{t("This name was provided by the app itself and is not verified.", locale)}</p>
      {clientHost ? <p class="muted">{t("App address: {{host}}", locale, { host: clientHost })}</p> : null}
      {requested.length > 0 ? (
        <>
          <p>{t("It will be able to:", locale)}</p>
          <ul>
            {requested.map((scope) => (
              <li>{t(SCOPE_LABELS[scope]!, locale)}</li>
            ))}
          </ul>
        </>
      ) : null}
      {redirectHost ? <p class="muted">{t("After you choose, you will be sent to {{host}}.", locale, { host: redirectHost })}</p> : null}
      <form method="post" action="/oauth/consent" class="form-row">
        <input type="hidden" name="oauth_query" value={query} />
        <button type="submit" name="accept" value="1" class="button button-primary">
          {t("Allow", locale)}
        </button>
        <button type="submit" name="accept" value="0" class="button">
          {t("Deny", locale)}
        </button>
      </form>
    </section>,
    { meta: noindexMeta(locale, "Allow access?") },
  );
});

oauth.use("/consent", csrf());
oauth.post("/consent", async (c) => {
  if (!c.var.session) return c.text("Unauthorized", 401);
  const form = await c.req.parseBody();
  const query = typeof form.oauth_query === "string" ? form.oauth_query : null;
  if (!(await verifiedQuery(c, query))) return invalid(c, "This authorization request is invalid or has expired. Please start again from the app.");
  try {
    const res = await c.var.auth.api.oauth2Consent({
      body: { accept: form.accept === "1", oauth_query: query ?? "" },
      headers: c.req.raw.headers,
    });
    return c.redirect(res.url, 302);
  } catch {
    return invalid(c, "Could not complete the authorization. Please start again from the app.");
  }
});
