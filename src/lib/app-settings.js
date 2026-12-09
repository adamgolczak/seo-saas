// App-wide switches set in /admin (`app_settings`). A missing row means the
// default the caller passes, so a fresh database runs with safe defaults.
import { eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { appSettings } from "../db/schema/index.js";

export async function getSetting(key, fallback, db = getDb()) {
  const [row] = await db
    .select({ value: appSettings.value, updatedAt: appSettings.updatedAt })
    .from(appSettings)
    .where(eq(appSettings.key, key));
  return row ? row.value : fallback;
}

/** The row itself (value, when and by whom), or null. */
export async function getSettingRow(key, db = getDb()) {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, key));
  return row ?? null;
}

export async function setSetting(key, value, userId = null, db = getDb()) {
  await db
    .insert(appSettings)
    .values({ key, value, updatedBy: userId, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { value, updatedBy: userId, updatedAt: new Date() },
    });
}
