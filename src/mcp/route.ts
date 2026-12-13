// POST /mcp: Streamable HTTP MCP endpoint (stateless). No cookie session, no csrf().
// Two kinds of Bearer credentials are accepted:
//   1. an OAuth access token (a JWT, three dot-separated parts) issued by the mcp() plugin in src/auth.ts,
//      verified by requireMcpAuth (signature against our own JWKS, issuer, audience = the /mcp resource,
//      expiry; `sub` is the user id, `scope` the granted scopes);
//   2. the user's personal access token (user.personalAccessToken; src/mcp/auth.ts).
// Anonymous callers get a bare 401 (no server info, no tool list) that points at the protected resource
// metadata (RFC 9728), so MCP clients can start the OAuth flow.
import { requireMcpAuth } from "@better-auth/mcp";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { Hono } from "hono";
import { cors } from "hono/cors";

import { createAuth, createDb, mcpResource } from "../auth";
import type { AppEnv } from "../env";
import { buildMcpServer } from "./server";
import { PERSONAL_ACCESS_TOKEN_SCOPES, findUserByPersonalAccessToken, parseScopes } from "./auth";

export const mcp = new Hono<AppEnv>();

mcp.use(
  "/mcp",
  cors({
    origin: "*",
    allowMethods: ["POST", "GET", "DELETE", "OPTIONS"],
    allowHeaders: ["Authorization", "Content-Type", "Mcp-Protocol-Version", "Mcp-Session-Id"],
    exposeHeaders: ["WWW-Authenticate", "Mcp-Session-Id"],
  }),
);

// OAuth access tokens are JWTs: header.payload.signature (base64url). Personal tokens contain no ".".
const JWT_SHAPE = /^[\w-]+\.[\w-]+\.[\w-]+$/;

mcp.post("/mcp", async (c) => {
  const resource = mcpResource(c.env);
  const unauthorized = () =>
    new Response(null, {
      status: 401,
      headers: {
        "WWW-Authenticate": `Bearer resource_metadata="${new URL(resource).origin}/.well-known/oauth-protected-resource/mcp"`,
      },
    });
  // Legacy protocol versions: `legacy: "stateless"` (the SDK default) also serves 2025-era clients, one
  // stateless request at a time. "reject" would turn them away; see the M2 report for the trade-off.
  const serve = (request: Request, userId: string, scopes: ReturnType<typeof parseScopes>) =>
    createMcpHandler(() => buildMcpServer({ db: createDb(c.env.DB), userId, scopes }), { legacy: "stateless" }).fetch(request);

  const match = c.req.header("Authorization")?.match(/^Bearer\s+(\S+)$/i);
  if (!match) return unauthorized();
  const token = match[1]!;

  if (JWT_SHAPE.test(token)) {
    // On failure the library answers 401 invalid_token (or 403 insufficient_scope) with the same
    // resource_metadata pointer. The scope check per tool stays in buildMcpServer (isError result).
    return requireMcpAuth(
      createAuth(c.env),
      (request, claims) => {
        const userId = typeof claims.sub === "string" ? claims.sub : "";
        if (!userId) return unauthorized();
        const scope = typeof claims.scope === "string" ? claims.scope : "";
        return serve(request, userId, parseScopes(scope));
      },
      { resource },
    )(c.req.raw);
  }

  const owner = await findUserByPersonalAccessToken(createDb(c.env.DB), token);
  if (!owner) return unauthorized();
  return serve(c.req.raw, owner.userId, PERSONAL_ACCESS_TOKEN_SCOPES);
});

mcp.on(["GET", "DELETE"], "/mcp", () => new Response(null, { status: 405, headers: { Allow: "POST, OPTIONS" } }));
