// Featured image (M5; PLAN "Image SEO", CLAUDE.md "Images"). Runs once per
// article, after both gates passed and before the customer sees it:
//
//   writer's `image.pixabay_query` (2 to 4 English words), then shorter,
//   then the primary keyword in Polish → first landscape photo not used on
//   this site yet → downloaded (never hotlinked) → WebP with a descriptive
//   file name and the writer's alt text (media.js) → on the version →
//   `in_review` (writer.js passToCustomer).
//
// An image is never worth holding an article back: no results, a missing
// API key or a Pixabay outage after the last retry sends the article to
// review without one (the customer can pick one in the editor) and counts it
// in /admin (`article.no_image`). It never fails the article.
import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { articleChecks, articleVersions, auditLog, media } from "../../db/schema/index.js";
import { storeImage } from "../media.js";
import { downloadImage, searchImages } from "../pixabay.js";
import { loadArticle, metaFor, passToCustomer, WriteError } from "./writer.js";

export const MAX_SEARCHES = 4;
export const ALT_MAX = 125;

/** The searches to try, in order: `[{ q, lang }]`. */
export function imageQueries(writerOutput, job) {
  const words = String(writerOutput?.image?.pixabay_query ?? "")
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6);
  const out = [];
  // "plumber fixing pipe" → "plumber fixing" (a shorter query finds more).
  for (let n = words.length; n >= Math.min(2, words.length) && n > 0; n -= 1) {
    out.push({ q: words.slice(0, n).join(" "), lang: "en" });
  }
  const keyword = String(job?.primary_keyword ?? "").trim();
  if (keyword) out.push({ q: keyword, lang: "pl" });
  const seen = new Set();
  return out
    .filter((s) => {
      const k = `${s.lang}:${s.q.toLowerCase()}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, MAX_SEARCHES);
}

/** The writer's alt text, tidied and cut at a word under 125 characters. */
export function altTextFor(version) {
  const raw = String(version.writerOutput?.image?.alt_text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const text = raw || String(version.title ?? "").trim();
  if (text.length <= ALT_MAX) return text;
  const cut = text.slice(0, ALT_MAX);
  return cut.slice(0, cut.lastIndexOf(" ") > 40 ? cut.lastIndexOf(" ") : ALT_MAX).trim();
}

/** First hit with a downloadable size whose Pixabay ID isn't in `used`. */
export function pickHit(hits, used = new Set()) {
  return (hits ?? []).find((h) => h.largeImageURL && !used.has(Number(h.id))) ?? null;
}

async function usedOnSite(db, siteId) {
  const rows = await db
    .select({ id: media.pixabayId })
    .from(media)
    .where(and(eq(media.siteId, siteId), isNotNull(media.pixabayId)));
  return new Set(rows.map((r) => Number(r.id)));
}

/**
 * Search until a photo not used on this site turns up; if every result was
 * already used, the first usable one (a repeat beats no image).
 */
async function findImage(db, row, version, { meta, fetchImpl, now }) {
  const used = await usedOnSite(db, row.site.id);
  let repeat = null;
  for (const s of imageQueries(version.writerOutput, row.article.job)) {
    const { hits } = await searchImages(s.q, { lang: s.lang }, meta, { fetchImpl, now, db });
    const fresh = pickHit(hits, used);
    if (fresh) return { hit: fresh, query: s };
    repeat ??= pickHit(hits) ? { hit: pickHit(hits), query: s } : null;
  }
  return repeat;
}

async function gatesPassed(db, versionId) {
  const rows = await db
    .select({ kind: articleChecks.kind, ok: articleChecks.ok })
    .from(articleChecks)
    .where(eq(articleChecks.articleVersionId, versionId))
    .orderBy(desc(articleChecks.createdAt));
  const latest = new Map();
  for (const r of rows) if (!latest.has(r.kind)) latest.set(r.kind, r.ok);
  return latest.get("lint") === true && latest.get("fact_check") === true;
}

async function loadVersion(db, articleId, versionId) {
  const [version] = await db
    .select()
    .from(articleVersions)
    .where(and(eq(articleVersions.id, versionId), eq(articleVersions.articleId, articleId)));
  if (!version) throw new WriteError("no_version");
  return version;
}

async function noImage(tx, row, reason, error = null) {
  await tx.insert(auditLog).values({
    actorKind: "system",
    customerId: row.site.customerId,
    siteId: row.site.id,
    action: "article.no_image",
    data: { article: row.article.id, reason, error },
  });
}

/** Attach the image (if any) and hand the article to the customer. */
async function finish(db, articleId, version, { mediaId, reason, error, now }) {
  return db.transaction(async (tx) => {
    const locked = await loadArticle(tx, articleId, { lock: true });
    if (locked.article.status !== "writing") return { skipped: locked.article.status };
    if (mediaId) {
      await tx
        .update(articleVersions)
        .set({ featuredMediaId: mediaId })
        .where(and(eq(articleVersions.id, version.id), isNull(articleVersions.featuredMediaId)));
    } else {
      await noImage(tx, locked, reason, error);
    }
    const out = await passToCustomer(tx, locked, version, now);
    return { ...out, mediaId: mediaId ?? null };
  });
}

/** The `article-image` job. */
export async function imageArticle(
  articleId,
  versionId,
  { pgbossJobId, fetchImpl, now = new Date(), db = getDb() } = {},
) {
  const row = await loadArticle(db, articleId);
  if (row.article.status !== "writing") return { skipped: row.article.status };
  const version = await loadVersion(db, articleId, versionId);
  if (!(await gatesPassed(db, version.id))) return { skipped: "gates" };

  let mediaId = version.featuredMediaId;
  if (!mediaId) {
    // A retry after the file was stored reuses it instead of fetching again.
    const [stored] = await db
      .select({ id: media.id })
      .from(media)
      .where(and(eq(media.articleId, articleId), eq(media.source, "pixabay")))
      .orderBy(desc(media.createdAt))
      .limit(1);
    mediaId = stored?.id ?? null;
  }
  if (!mediaId) {
    const meta = metaFor(row, "image", pgbossJobId);
    const found = await findImage(db, row, version, { meta, fetchImpl, now });
    if (!found) return finish(db, articleId, version, { reason: "no_results", now });
    const file = await downloadImage(found.hit.largeImageURL, meta, { fetchImpl, db });
    const altText = altTextFor(version);
    const stored = await storeImage(
      file.data,
      {
        siteId: row.site.id,
        articleId,
        source: "pixabay",
        // Describes the picture (image SEO); the slug when there's no alt text.
        fileName: altText || version.slug,
        altText,
        sourceUrl: found.hit.largeImageURL,
        originalMime: file.mime,
        pixabayId: found.hit.id,
        pixabayPageUrl: found.hit.pageURL,
      },
      db,
    );
    mediaId = stored.id;
  }
  return finish(db, articleId, version, { mediaId, now });
}

/**
 * The image job gave up (last retry, or an error that would repeat such as
 * a missing API key): the article goes to review without an image.
 */
export async function passWithoutImage(
  articleId,
  versionId,
  error,
  { now = new Date(), db = getDb() } = {},
) {
  const row = await loadArticle(db, articleId);
  if (row.article.status !== "writing") return { skipped: row.article.status };
  const version = await loadVersion(db, articleId, versionId);
  if (!(await gatesPassed(db, version.id))) return { skipped: "gates" };
  return finish(db, articleId, version, {
    reason: "error",
    error: String(error).slice(0, 500),
    now,
  });
}
