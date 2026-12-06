// "Zmień obraz" in the article editor (M5 step 4d; docs/ux-plan.md 3.4):
// the customer searches Pixabay or uploads their own photo, then saves the
// pick with the editor like any other field (featuredMediaId, editor.js).
//
// - Search and pick call Pixabay, so each is a job (`image-request`) with a
//   row in `image_requests` that the editor polls. A search answered from
//   the 24 h cache (`image_searches`, required by Pixabay) needs no job.
// - Queries are Polish (lang "pl"); nothing found → the job tries English.
// - A pick downloads the 1280 px file (never hotlinked), stores it as WebP
//   (media.js) with the article's current alt text; it isn't on the article
//   until the customer saves.
// - An upload needs no external call: checked with sharp (JPEG, PNG, WebP,
//   AVIF or GIF, at most 10 MB) and stored the same way.
// - At most HOURLY_LIMIT searches, picks and uploads per site an hour.
import { and, count, desc, eq, gt } from "drizzle-orm";
import sharp from "sharp";
import { getDb } from "../../db/index.js";
import {
  articles,
  articleVersions,
  imageRequests,
  imageSearches,
  media,
  sites,
} from "../../db/schema/index.js";
import { QUEUES } from "../../jobs/queues.js";
import { storeImage } from "../media.js";
import { CACHE_MS, downloadImage, searchImages, searchKey } from "../pixabay.js";
import { ALT_MAX, altTextFor } from "./image.js";
import { EDITABLE, ReviewError } from "./review.js";

export const HOURLY_LIMIT = 60;
export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
export const QUERY_MAX = 100;
const UPLOAD_FORMATS = new Set(["jpeg", "png", "webp", "avif", "gif"]);

/** What the editor shows of a search hit (the 640 px URL, for the results only). */
const clientHit = (h) => ({
  id: Number(h.id),
  previewUrl: h.webformatURL,
  tags: h.tags ?? "",
  user: h.user ?? "",
  pageUrl: h.pageURL ?? null,
  width: h.imageWidth ?? null,
  height: h.imageHeight ?? null,
});

/** What the editor shows of a stored image. */
export const clientMedia = (siteId, m) => ({
  id: m.id,
  url: `/app/sites/${siteId}/media/${m.id}`,
  altText: m.altText ?? "",
  width: m.width ?? null,
  height: m.height ?? null,
});

/** Trim and collapse spaces; at most ALT_MAX characters. */
export const cleanAlt = (s) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, ALT_MAX)
    .trim();

/** The search box's first value: the article's primary keyword (Polish). */
export function suggestedQuery(article, version) {
  const keyword = String(article?.job?.primary_keyword ?? "").trim();
  return (keyword || String(version?.title ?? "").trim()).slice(0, QUERY_MAX);
}

/** The article (must take customer changes) with its current version and site. */
async function editableArticle(db, siteId, articleId) {
  const [row] = await db
    .select({ article: articles, version: articleVersions, site: sites })
    .from(articles)
    .innerJoin(articleVersions, eq(articleVersions.id, articles.currentVersionId))
    .innerJoin(sites, eq(sites.id, articles.siteId))
    .where(and(eq(articles.id, articleId), eq(articles.siteId, siteId)));
  if (!row) throw new ReviewError("not_found");
  if (!EDITABLE.includes(row.article.status)) throw new ReviewError("status");
  return row;
}

/** Searches, picks and uploads this site made in the last hour. */
async function checkLimit(db, siteId, now) {
  const since = new Date(now.getTime() - 60 * 60_000);
  const [[a], [b]] = await Promise.all([
    db
      .select({ n: count() })
      .from(imageRequests)
      .where(and(eq(imageRequests.siteId, siteId), gt(imageRequests.createdAt, since))),
    db
      .select({ n: count() })
      .from(media)
      .where(and(eq(media.siteId, siteId), eq(media.source, "upload"), gt(media.createdAt, since))),
  ]);
  if (Number(a.n) + Number(b.n) >= HOURLY_LIMIT) throw new ReviewError("too_many");
}

/** A fresh cached answer, or null. */
async function cachedSearch(db, queryKey, now) {
  const [row] = await db
    .select()
    .from(imageSearches)
    .where(
      and(
        eq(imageSearches.queryKey, queryKey),
        gt(imageSearches.fetchedAt, new Date(now.getTime() - CACHE_MS)),
      ),
    );
  return row ?? null;
}

/** The alt text a new image starts with: the current image's, else the writer's. */
async function currentAlt(db, version) {
  if (version.featuredMediaId) {
    const [m] = await db
      .select({ altText: media.altText })
      .from(media)
      .where(eq(media.id, version.featuredMediaId));
    if (m?.altText) return m.altText;
  }
  return altTextFor(version);
}

async function queue(tx, requestId, send) {
  // Lazy: keeps pg-boss out of code paths (and tests) that never send.
  const sendJob = send ?? (await import("../../jobs/producer.js")).sendJob;
  await sendJob(QUEUES.IMAGE_REQUEST, { requestId }, {}, tx);
}

/**
 * Start a search. A fresh cached Polish answer with results comes back at
 * once (`{ status: "done", hits }`); otherwise a job is queued
 * (`{ status: "queued", requestId }`).
 */
export async function startImageSearch(
  { siteId, articleId, query, userId },
  { now = new Date(), db = getDb(), send } = {},
) {
  const q = String(query ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, QUERY_MAX);
  if (!q) throw new ReviewError("empty_query");
  await editableArticle(db, siteId, articleId);
  const queryKey = searchKey(q, { lang: "pl" });
  const cached = await cachedSearch(db, queryKey, now);
  if (cached?.hits?.length) {
    // Still recorded (done at once), so a pick can find the answer.
    const [row] = await db
      .insert(imageRequests)
      .values({
        siteId,
        articleId,
        kind: "search",
        query: q,
        lang: "pl",
        queryKey,
        status: "done",
        createdBy: userId,
        finishedAt: now,
      })
      .returning();
    return { status: "done", requestId: row.id, hits: cached.hits.map(clientHit) };
  }
  await checkLimit(db, siteId, now);
  const id = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(imageRequests)
      .values({
        siteId,
        articleId,
        kind: "search",
        query: q,
        lang: "pl",
        queryKey,
        createdBy: userId,
      })
      .returning({ id: imageRequests.id });
    await queue(tx, row.id, send);
    return row.id;
  });
  return { status: "queued", requestId: id };
}

/**
 * Pick a hit from a finished search. A photo this article already stored
 * comes back at once; otherwise a download job is queued.
 */
export async function startImagePick(
  { siteId, articleId, searchRequestId, pixabayId, userId },
  { now = new Date(), db = getDb(), send } = {},
) {
  await editableArticle(db, siteId, articleId);
  const [search] = await db
    .select()
    .from(imageRequests)
    .where(
      and(
        eq(imageRequests.id, searchRequestId),
        eq(imageRequests.siteId, siteId),
        eq(imageRequests.articleId, articleId),
        eq(imageRequests.kind, "search"),
        eq(imageRequests.status, "done"),
      ),
    );
  if (!search) throw new ReviewError("not_found");
  const cached = await cachedSearch(db, search.queryKey, now);
  // The download URLs are valid 24 hours, as long as the cache.
  if (!cached) throw new ReviewError("expired");
  const id = Number(pixabayId);
  if (!cached.hits.some((h) => Number(h.id) === id)) throw new ReviewError("not_found");

  const [stored] = await db
    .select()
    .from(media)
    .where(and(eq(media.articleId, articleId), eq(media.pixabayId, id)))
    .orderBy(desc(media.createdAt))
    .limit(1);
  if (stored) return { status: "done", media: clientMedia(siteId, stored) };

  await checkLimit(db, siteId, now);
  const requestId = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(imageRequests)
      .values({
        siteId,
        articleId,
        kind: "pick",
        query: search.query,
        lang: search.lang,
        queryKey: search.queryKey,
        pixabayId: id,
        createdBy: userId,
      })
      .returning({ id: imageRequests.id });
    await queue(tx, row.id, send);
    return row.id;
  });
  return { status: "queued", requestId };
}

/** What the editor's poll gets back for one request. */
export async function imageRequestStatus({ siteId, requestId }, { db = getDb() } = {}) {
  const [row] = await db
    .select()
    .from(imageRequests)
    .where(and(eq(imageRequests.id, requestId), eq(imageRequests.siteId, siteId)));
  if (!row) throw new ReviewError("not_found");
  const out = { status: row.status, kind: row.kind, requestId: row.id };
  if (row.status === "failed") return { ...out, error: row.error?.split(":")[0] ?? "generic" };
  if (row.status !== "done") return out;
  if (row.kind === "search") {
    const [s] = await db
      .select({ hits: imageSearches.hits })
      .from(imageSearches)
      .where(eq(imageSearches.queryKey, row.queryKey));
    return { ...out, hits: (s?.hits ?? []).map(clientHit) };
  }
  const [m] = row.mediaId ? await db.select().from(media).where(eq(media.id, row.mediaId)) : [];
  return m ? { ...out, media: clientMedia(siteId, m) } : { ...out, status: "failed" };
}

/** The `image-request` job: run one search or pick. */
export async function runImageRequest(
  requestId,
  { pgbossJobId, fetchImpl, now = new Date(), db = getDb() } = {},
) {
  const [row] = await db
    .select({ request: imageRequests, customerId: sites.customerId })
    .from(imageRequests)
    .innerJoin(sites, eq(sites.id, imageRequests.siteId))
    .where(eq(imageRequests.id, requestId));
  if (!row) return { skipped: "missing" };
  const r = row.request;
  if (r.status !== "queued") return { skipped: r.status };
  const meta = {
    purpose: "image",
    customerId: row.customerId,
    siteId: r.siteId,
    articleId: r.articleId,
    pgbossJobId,
  };
  const deps = { fetchImpl, now, db };

  if (r.kind === "search") {
    let lang = "pl";
    let found = await searchImages(r.query, { lang }, meta, deps);
    if (!found.hits.length) {
      lang = "en";
      found = await searchImages(r.query, { lang }, meta, deps);
    }
    await db
      .update(imageRequests)
      .set({ status: "done", lang, queryKey: searchKey(r.query, { lang }), finishedAt: now })
      .where(eq(imageRequests.id, r.id));
    return { kind: "search", lang, hits: found.hits.length };
  }

  const [s] = await db
    .select({ hits: imageSearches.hits })
    .from(imageSearches)
    .where(eq(imageSearches.queryKey, r.queryKey));
  const hit = (s?.hits ?? []).find((h) => Number(h.id) === Number(r.pixabayId));
  if (!hit?.largeImageURL) {
    const err = new Error("hit no longer in the search cache");
    err.code = "expired";
    err.permanent = true;
    throw err;
  }
  // A retry after the file was stored reuses it.
  let [stored] = await db
    .select()
    .from(media)
    .where(and(eq(media.articleId, r.articleId), eq(media.pixabayId, Number(r.pixabayId))))
    .limit(1);
  if (!stored) {
    const [current] = await db
      .select({ version: articleVersions })
      .from(articles)
      .innerJoin(articleVersions, eq(articleVersions.id, articles.currentVersionId))
      .where(eq(articles.id, r.articleId));
    const altText = cleanAlt(await currentAlt(db, current.version));
    const file = await downloadImage(hit.largeImageURL, meta, { fetchImpl, db });
    stored = await storeImage(
      file.data,
      {
        siteId: r.siteId,
        articleId: r.articleId,
        source: "pixabay",
        fileName: altText || current.version.slug,
        altText,
        sourceUrl: hit.largeImageURL,
        originalMime: file.mime,
        pixabayId: hit.id,
        pixabayPageUrl: hit.pageURL,
      },
      db,
    );
  }
  await db
    .update(imageRequests)
    .set({ status: "done", mediaId: stored.id, finishedAt: now })
    .where(eq(imageRequests.id, r.id));
  return { kind: "pick", mediaId: stored.id };
}

/** The job gave up: the editor shows the error and the customer can try again. */
export async function failImageRequest(requestId, error, { now = new Date(), db = getDb() } = {}) {
  await db
    .update(imageRequests)
    .set({ status: "failed", error: String(error).slice(0, 500), finishedAt: now })
    .where(and(eq(imageRequests.id, requestId), eq(imageRequests.status, "queued")));
}

/** The customer's own photo. Returns the stored image for the editor. */
export async function uploadImage(
  { siteId, articleId, data, userId: _userId },
  { now = new Date(), db = getDb() } = {},
) {
  const { version } = await editableArticle(db, siteId, articleId);
  if (!data?.length) throw new ReviewError("bad_image");
  if (data.length > UPLOAD_MAX_BYTES) throw new ReviewError("too_large");
  let format;
  try {
    ({ format } = await sharp(data).metadata());
  } catch {
    throw new ReviewError("bad_image");
  }
  if (!UPLOAD_FORMATS.has(format)) throw new ReviewError("bad_image");
  await checkLimit(db, siteId, now);
  const altText = cleanAlt(await currentAlt(db, version));
  const stored = await storeImage(
    data,
    {
      siteId,
      articleId,
      source: "upload",
      fileName: altText || version.slug,
      altText,
      originalMime: `image/${format}`,
    },
    db,
  );
  return clientMedia(siteId, stored);
}
