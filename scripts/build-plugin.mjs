// Build the WordPress plugin zip and publish it as the current release (D3).
//   npm run plugin:build -- [--changelog "text"] [--no-publish]
// Bakes APP_URL into the plugin (SEOA_APP_URL and the Update URI header),
// writes STORAGE_DIR/plugin/seo-articles-<version>.zip and records it in
// plugin_releases. Bump the Version header and SEOA_VERSION for every release.
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { sql } from "drizzle-orm";
import { getConfig } from "../src/lib/config.js";
import { closeDb, getDb } from "../src/db/index.js";
import { createZip } from "../src/lib/zip.js";
import { compileTranslations } from "./plugin-i18n.mjs";

const SRC = path.resolve(import.meta.dirname, "../wordpress-plugin/seo-articles");
const { values: args } = parseArgs({
  options: { changelog: { type: "string" }, "no-publish": { type: "boolean" } },
});

async function files(dir, prefix = "") {
  const out = [];
  for (const entry of await readdir(path.join(dir, prefix), { withFileTypes: true })) {
    const rel = path.posix.join(prefix, entry.name);
    if (entry.name.startsWith(".")) continue;
    if (entry.isDirectory()) out.push(...(await files(dir, rel)));
    else out.push(rel);
  }
  return out.sort();
}

export function bakeMainFile(source, appUrl) {
  const version = /^\s*\*\s*Version:\s*(\S+)/m.exec(source)?.[1];
  const constant = /define\(\s*'SEOA_VERSION',\s*'([^']+)'\s*\)/.exec(source)?.[1];
  if (!version || version !== constant) {
    throw new Error(`Version header (${version}) and SEOA_VERSION (${constant}) must match`);
  }
  const marker = /define\( 'SEOA_APP_URL', '[^']*' \); \/\/ seoa-build:app-url/;
  if (!marker.test(source)) throw new Error("SEOA_APP_URL build marker not found");
  const baked = source
    .replace(marker, `define( 'SEOA_APP_URL', '${appUrl}' ); // seoa-build:app-url`)
    .replace(/^(\s*\*\s*Update URI:\s*).*$/m, `$1${appUrl}/api/plugin/v1/update`);
  return {
    version,
    baked,
    minWp: /Requires at least:\s*(\S+)/.exec(source)?.[1],
    minPhp: /Requires PHP:\s*(\S+)/.exec(source)?.[1],
  };
}

async function main() {
  const config = getConfig();
  await compileTranslations();
  const main = await readFile(path.join(SRC, "seo-articles.php"), "utf8");
  const { version, baked, minWp, minPhp } = bakeMainFile(main, config.appUrl);
  const entries = [];
  for (const rel of await files(SRC)) {
    const data =
      rel === "seo-articles.php" ? Buffer.from(baked) : await readFile(path.join(SRC, rel));
    entries.push({ name: `seo-articles/${rel}`, data });
  }
  const zip = createZip(entries);
  const sha256 = createHash("sha256").update(zip).digest("hex");
  const zipPath = path.posix.join("plugin", `seo-articles-${version}.zip`);
  const full = path.resolve(config.storageDir, zipPath);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, zip);
  console.log(`built ${full} (${zip.length} bytes, sha256 ${sha256}, app ${config.appUrl})`);
  if (args["no-publish"]) return;

  const db = getDb();
  await db.transaction(async (tx) => {
    const { rows } = await tx.execute(
      sql`SELECT sha256 FROM plugin_releases WHERE version = ${version} FOR UPDATE`,
    );
    if (rows[0] && rows[0].sha256 !== sha256) {
      console.log(
        `note: release ${version} existed with other contents; replaced (bump the version for customers)`,
      );
    }
    await tx.execute(sql`UPDATE plugin_releases SET is_current = false WHERE is_current`);
    await tx.execute(sql`
      INSERT INTO plugin_releases (version, zip_path, sha256, min_wp, min_php, changelog, is_current)
      VALUES (${version}, ${zipPath}, ${sha256}, ${minWp}, ${minPhp}, ${args.changelog ?? null}, true)
      ON CONFLICT (version) DO UPDATE SET zip_path = excluded.zip_path, sha256 = excluded.sha256,
        min_wp = excluded.min_wp, min_php = excluded.min_php,
        changelog = COALESCE(excluded.changelog, plugin_releases.changelog), is_current = true,
        released_at = now()
    `);
  });
  console.log(`release ${version} is current`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main()
    .then(() => closeDb())
    .catch(async (err) => {
      console.error(err.message);
      await closeDb();
      process.exit(1);
    });
}
