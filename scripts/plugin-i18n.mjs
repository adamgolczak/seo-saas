// Compile the plugin's .po files to .mo and .l10n.php (npm run plugin:i18n).
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildL10nPhp, buildMo, parsePo } from "../src/lib/plugin/po.js";

const dir = path.resolve(import.meta.dirname, "../wordpress-plugin/seo-articles/languages");

export async function compileTranslations() {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".po"));
  for (const f of files) {
    const entries = parsePo(await readFile(path.join(dir, f), "utf8"));
    const base = f.slice(0, -3);
    await writeFile(path.join(dir, `${base}.mo`), buildMo(entries));
    await writeFile(path.join(dir, `${base}.l10n.php`), buildL10nPhp(entries));
    console.log(`${f}: ${entries.length - 1} strings`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await compileTranslations();
