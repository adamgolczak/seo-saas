// Plugin releases served by the app (D3). Zips are built by
// `npm run plugin:build` into STORAGE_DIR/plugin and recorded in plugin_releases.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { pluginReleases } from "../../db/schema/index.js";
import { getConfig } from "../config.js";

export const PLUGIN_SLUG = "seo-articles";

export async function currentRelease(db = getDb()) {
  const [row] = await db.select().from(pluginReleases).where(eq(pluginReleases.isCurrent, true));
  return row ?? null;
}

export async function getRelease(version, db = getDb()) {
  const [row] = await db.select().from(pluginReleases).where(eq(pluginReleases.version, version));
  return row ?? null;
}

export function zipFileName(version) {
  return `${PLUGIN_SLUG}-${version}.zip`;
}

export function downloadUrl(version) {
  return `${getConfig().appUrl}/api/plugin/download/${zipFileName(version)}`;
}

/** The zip bytes of a release, or null when the file is missing. */
export async function readReleaseZip(release) {
  const root = path.resolve(getConfig().storageDir);
  const full = path.resolve(root, release.zipPath);
  if (!full.startsWith(root + path.sep)) return null;
  try {
    return await readFile(full);
  } catch {
    return null;
  }
}
