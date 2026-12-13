// OAuth discovery documents for the remote MCP server, served at the origin root (Better Auth only
// serves them under its basePath /api/auth). Mounted before the session middleware. GET (and HEAD) only,
// CORS "*" because browser based MCP clients read them cross-origin.
//
// - /.well-known/oauth-protected-resource[/mcp]  RFC 9728. Built by the mcp plugin's onRequest hook, which
//   answers these two paths for any request given to auth.handler (the bare path and the one with the
//   resource path /mcp inserted).
// - /.well-known/oauth-authorization-server/api/auth  RFC 8414 for the issuer `{origin}/api/auth`
//   (path inserted), from @better-auth/oauth-provider's helper.
// There is no openid-configuration: the `openid` scope is not enabled (plain OAuth server).
import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider";
import { Hono } from "hono";
import { cors } from "hono/cors";

import { createAuth } from "../auth";
import type { AppEnv } from "../env";

export const wellKnown = new Hono<AppEnv>();

wellKnown.use("/.well-known/*", cors({ origin: "*", allowMethods: ["GET", "HEAD", "OPTIONS"] }));

wellKnown.on(["GET", "HEAD"], ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"], (c) =>
  createAuth(c.env).handler(c.req.raw),
);

wellKnown.on(["GET", "HEAD"], "/.well-known/oauth-authorization-server/api/auth", (c) =>
  oauthProviderAuthServerMetadata(createAuth(c.env))(c.req.raw),
);
