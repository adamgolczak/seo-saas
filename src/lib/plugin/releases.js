// Plugin releases served by the app (D3). Zips are built by
// `npm run plugin:build` into STORAGE_DIR/plugin and recorded in plugin_releases.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { pluginReleases } from "../../db/schema/index.js";
import { getConfig } from "../config.js";

export const PLUGIN_SLUG = "seo-articles";

/** App features that need a newer plugin than the first one (key → version). */
export const PLUGIN_FEATURES = [
  { key: "categories", version: "0.1.4" },
  // Posts from WordPress (D158): `adopt_post`, SEO fields written only when sent.
  { key: "adopt", version: "0.1.7" },
  // Search Console verification (D170): `set_site_verification`.
  { key: "google", version: "0.1.8" },
];
/** First release that turns WordPress's automatic updates on for itself. */
export const AUTO_UPDATE_VERSION = "0.1.5";
/**
 * A release newer than the site's plugin, needed by no feature, is not
 * mentioned for this long: automatic updates (0.1.5+) install it meanwhile.
 */
const QUIET_DAYS = 2;

/** "0.1.10" >= "0.1.4"; unknown versions are old. */
export function versionAtLeast(version, min) {
  if (!version) return false;
  const a = String(version).split(/[.-]/).map(Number);
  const b = String(min).split(".").map(Number);
  for (let i = 0; i < b.length; i++) {
    const x = Number.isFinite(a[i]) ? a[i] : 0;
    if (x !== b[i]) return x > b[i];
  }
  return true;
}

/**
 * Whether to tell the customer to update the plugin, or null. `missing`:
 * features that don't work until they do (then always shown); otherwise
 * shown once the release is QUIET_DAYS old, or at once when the site's
 * plugin is too old to update itself.
 */
export function pluginUpdateState(site, release, now = new Date()) {
  const live = site?.connectionStatus === "connected" || site?.connectionStatus === "stale";
  if (!live || !site.pluginVersion || !release?.version) return null;
  if (versionAtLeast(site.pluginVersion, release.version)) return null;
  const missing = PLUGIN_FEATURES.filter(
    (f) =>
      versionAtLeast(release.version, f.version) && !versionAtLeast(site.pluginVersion, f.version),
  ).map((f) => f.key);
  const autoUpdates = versionAtLeast(site.pluginVersion, AUTO_UPDATE_VERSION);
  const released = release.releasedAt ? new Date(release.releasedAt).getTime() : 0;
  const fresh = now.getTime() - released < QUIET_DAYS * 86_400_000;
  if (!missing.length && autoUpdates && fresh) return null;
  return { current: site.pluginVersion, latest: release.version, missing, autoUpdates };
}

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
