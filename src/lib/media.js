// Images we host until the plugin copies them into the WordPress media
// library (SCHEMA.md `media`). Always stored as WebP under STORAGE_DIR/media.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { media } from "../db/schema/index.js";
import { getConfig } from "./config.js";

/** A clean file name: lower-case ASCII words joined by "-", no diacritics, .webp. */
export function webpFileName(text) {
  const base = String(text ?? "")
    .replace(/ł/g, "l")
    .replace(/Ł/g, "L")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");
  return `${base || "obraz"}.webp`;
}

/** Convert any image sharp can read to WebP (max 1600 px wide). */
export async function toWebp(input, { quality = 80, maxWidth = 1600 } = {}) {
  const { data, info } = await sharp(input)
    .rotate()
    .resize({ width: maxWidth, withoutEnlargement: true })
    .webp({ quality })
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/**
 * Convert, store and record one image. Returns the `media` row.
 * `meta`: { siteId, articleId?, source, fileName (or text to build it),
 * altText, sourceUrl?, originalMime?, pixabayId?, pixabayPageUrl? }
 */
export async function storeImage(input, meta, db = getDb()) {
  const { data, width, height } = await toWebp(input);
  const relative = path.join("media", meta.siteId, `${randomUUID()}.webp`);
  const full = path.resolve(getConfig().storageDir, relative);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, data);
  const [row] = await db
    .insert(media)
    .values({
      siteId: meta.siteId,
      articleId: meta.articleId ?? null,
      source: meta.source,
      pixabayId: meta.pixabayId ?? null,
      pixabayPageUrl: meta.pixabayPageUrl ?? null,
      sourceUrl: meta.sourceUrl ?? null,
      originalMime: meta.originalMime ?? null,
      storagePath: relative,
      fileName: webpFileName(meta.fileName),
      altText: meta.altText ?? null,
      width,
      height,
      bytes: data.length,
      sha256: createHash("sha256").update(data).digest("hex"),
    })
    .returning();
  return row;
}

/** The stored file of a site's image, or null. */
export async function readSiteImage(siteId, mediaId, db = getDb()) {
  const [row] = await db
    .select()
    .from(media)
    .where(and(eq(media.id, mediaId), eq(media.siteId, siteId)));
  if (!row) return null;
  const root = path.resolve(getConfig().storageDir);
  const full = path.resolve(root, row.storagePath);
  if (!full.startsWith(root + path.sep)) return null;
  return { row, data: await readFile(full) };
}
