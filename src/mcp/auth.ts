// Bearer credentials for the MCP endpoint besides OAuth: the user's existing personal access token
// (user.personalAccessToken, the same one the token API and the iOS Shortcuts use; rotated at
// POST /:userName/settings/token). A personal access token grants both scopes.
import { eq } from "drizzle-orm";

import * as schema from "../db/schema";
import type { Db } from "../pages/repository";

export type McpScope = "read" | "write";

export const parseScopes = (value: string): McpScope[] =>
  value.split(" ").filter((s): s is McpScope => s === "read" || s === "write");

export const PERSONAL_ACCESS_TOKEN_SCOPES: McpScope[] = ["read", "write"];

// The owner of a personal access token, or null when no user has it.
export const findUserByPersonalAccessToken = async (db: Db, token: string): Promise<{ userId: string } | null> => {
  if (token === "" || token.length > 200) return null;
  const [row] = await db
    .select({ id: schema.user.id })
    .from(schema.user)
    .where(eq(schema.user.personalAccessToken, token))
    .limit(1);
  return row ? { userId: row.id } : null;
};
