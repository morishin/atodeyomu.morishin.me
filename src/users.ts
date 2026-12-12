// User row updates shared by /welcome and the profile / settings routes (src/account.tsx).
import { eq } from "drizzle-orm";

import { createDb, generatePersonalAccessToken } from "./auth";
import * as schema from "./db/schema";
import type { Locale } from "./i18n";
import { t } from "./i18n";
import { INVALID_NAME_CHAR, isReservedName } from "./reserved-names";

type Db = ReturnType<typeof createDb>;

// Old requestUpdateUserName, used by both /welcome and "Edit Profile" (the old ProfileSettingsDialog
// called the same Server Action):
// - [a-zA-Z0-9_-] only (old check, English-only message as in the old app). The empty string is
//   rejected too (the old app let it through; it makes `/` redirect to itself).
// - Reserved names (src/reserved-names.ts) -> "This name is not available." (new in the rebuild).
// - Any DB error (e.g. UNIQUE on name) -> "This name is already taken." (old).
// - On success the name is saved and registerCompleted = true (old).
// Returns the error message, or null on success.
export const saveUserName = async (db: Db, userId: string, name: string, locale: Locale): Promise<string | null> => {
  if (name === "" || INVALID_NAME_CHAR.test(name)) return "Invalid character in user name. Use [a-zA-Z0-9_-].";
  if (isReservedName(name)) return t("This name is not available.", locale);
  try {
    await db.update(schema.user).set({ name, registerCompleted: true }).where(eq(schema.user.id, userId));
  } catch (error) {
    console.error(error);
    return t("This name is already taken.", locale);
  }
  return null;
};

// Old requestChangeVisibility.
export const setUserPrivate = async (db: Db, userId: string, isPrivate: boolean): Promise<void> => {
  await db.update(schema.user).set({ private: isPrivate }).where(eq(schema.user.id, userId));
};

// Old requestAccessTokenRotate: a new 40-char hex token; the old one stops working at once.
export const rotatePersonalAccessToken = async (db: Db, userId: string): Promise<string> => {
  const token = generatePersonalAccessToken();
  await db.update(schema.user).set({ personalAccessToken: token }).where(eq(schema.user.id, userId));
  return token;
};

export const findPersonalAccessToken = async (db: Db, userId: string): Promise<string | null> => {
  const [row] = await db
    .select({ token: schema.user.personalAccessToken })
    .from(schema.user)
    .where(eq(schema.user.id, userId))
    .limit(1);
  return row?.token ?? null;
};

export const setUserImage = async (db: Db, userId: string, image: string): Promise<void> => {
  await db.update(schema.user).set({ image }).where(eq(schema.user.id, userId));
};

// Old requestDeleteUser: delete the user row; ON DELETE CASCADE removes session / account / page.
// (Like the old app, the profile picture object in storage is not deleted.)
export const deleteUser = async (db: Db, userId: string): Promise<void> => {
  await db.delete(schema.user).where(eq(schema.user.id, userId));
};
