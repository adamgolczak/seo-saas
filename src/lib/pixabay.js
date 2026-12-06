// Pixabay image search and download (free API). Checked against
// https://pixabay.com/api/docs/ on 2026-12-06:
// - GET https://pixabay.com/api/?key=…&q=… (q at most 100 characters;
//   lang includes "pl"; image_type, orientation, min_width, safesearch,
//   order, per_page 3 to 200);
// - hits carry id, pageURL, tags, webformatURL (640 px, valid 24 h),
//   largeImageURL (1280 px), imageWidth, imageHeight, user;
// - 100 requests per 60 s per key, HTTP 429 when exceeded; errors are a
//   status code with a plain-text body;
// - requests must be cached for 24 hours (image_searches), and images must
//   be downloaded to our own server, never hotlinked (we re-host them in the
//   WordPress media library as WebP).
// Every call is logged in `api_calls` with cost 0 (free).
import { createHash } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { imageSearches } from "../db/schema/index.js";
import { getConfig } from "./config.js";
import { withApiCall } from "./costs.js";

export const API_URL = "https://pixabay.com/api/";
export const CACHE_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 30_000;
const MAX_BYTES = 15 * 1024 * 1024;

// A featured image: a landscape photo wide enough for a 1200 px social card.
export const SEARCH_DEFAULTS = Object.freeze({
  image_type: "photo",
  orientation: "horizontal",
  min_width: 1200,
  safesearch: "true",
  order: "popular",
  per_page: 20,
});

export class PixabayError extends Error {
  constructor(message, { code, permanent = false, httpStatus = null } = {}) {
    super(message);
    this.code = code;
    this.permanent = permanent;
    this.status = httpStatus;
  }
}

/** Search parameters without the key, in a fixed order (the cache key). */
export function searchParams(q, { lang = "en" } = {}) {
  return { q: String(q).trim().slice(0, 100), lang, ...SEARCH_DEFAULTS };
}

const keyOf = (params) =>
  createHash("sha256")
    .update(JSON.stringify(Object.entries(params).sort(([a], [b]) => a.localeCompare(b))))
    .digest("hex");

/** The `image_searches.query_key` of a search. */
export const searchKey = (q, opts) => keyOf(searchParams(q, opts));

// Only what we use; the rest of a hit stays out of the cache.
const slim = (h) => ({
  id: h.id,
  pageURL: h.pageURL,
  tags: h.tags,
  largeImageURL: h.largeImageURL,
  webformatURL: h.webformatURL,
  imageWidth: h.imageWidth,
  imageHeight: h.imageHeight,
  user: h.user,
});

function httpError(res, text, what) {
  const status = res.status;
  return new PixabayError(`Pixabay ${what}: HTTP ${status} ${String(text).slice(0, 200)}`, {
    code: status === 429 ? "rate_limited" : `http_${status}`,
    // A bad key or a bad request fails the same way again; 429 and 5xx don't.
    permanent: status >= 400 && status < 500 && status !== 429,
    httpStatus: status,
  });
}

/**
 * Search photos. Answers younger than 24 hours come from `image_searches`
 * without a call. `meta` is the `api_calls` attribution. Returns
 * `{ hits, totalHits, cached }`.
 */
export async function searchImages(
  q,
  { lang = "en" } = {},
  meta = {},
  { fetchImpl = fetch, now = new Date(), db = getDb() } = {},
) {
  const params = searchParams(q, { lang });
  const queryKey = keyOf(params);
  const [hit] = await db
    .select()
    .from(imageSearches)
    .where(
      and(
        eq(imageSearches.queryKey, queryKey),
        gt(imageSearches.fetchedAt, new Date(now.getTime() - CACHE_MS)),
      ),
    );
  if (hit) return { hits: hit.hits, totalHits: hit.totalHits, cached: true };

  const key = getConfig().pixabayApiKey;
  if (!key) {
    throw new PixabayError("PIXABAY_API_KEY is not set", { code: "no_key", permanent: true });
  }
  const url = `${API_URL}?${new URLSearchParams({ key, ...params })}`;
  const body = await withApiCall(
    { provider: "pixabay", operation: "api/search", ...meta },
    async () => {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      const text = await res.text();
      if (!res.ok) throw httpError(res, text, "search");
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        throw new PixabayError("Pixabay search: not JSON", { code: "bad_json" });
      }
      return {
        result: json,
        httpStatus: res.status,
        usageRaw: {
          total_hits: json.totalHits ?? null,
          rate_remaining: res.headers?.get?.("x-ratelimit-remaining") ?? null,
        },
      };
    },
    db,
  );
  const hits = (body.hits ?? []).map(slim);
  const totalHits = Number.isFinite(body.totalHits) ? body.totalHits : hits.length;
  await db
    .insert(imageSearches)
    .values({ queryKey, params, hits, totalHits, fetchedAt: now })
    .onConflictDoUpdate({
      target: imageSearches.queryKey,
      set: { params, hits, totalHits, fetchedAt: now },
    });
  return { hits, totalHits, cached: false };
}

/** True for an https URL on pixabay.com or one of its subdomains (the CDN). */
export function isPixabayUrl(value) {
  try {
    const u = new URL(value);
    return (
      u.protocol === "https:" &&
      (u.hostname === "pixabay.com" || u.hostname.endsWith(".pixabay.com"))
    );
  } catch {
    return false;
  }
}

/**
 * Download one image from a search hit (largeImageURL). Only Pixabay hosts
 * are fetched. Returns `{ data: Buffer, mime }`.
 */
export async function downloadImage(url, meta = {}, { fetchImpl = fetch, db = getDb() } = {}) {
  if (!isPixabayUrl(url)) {
    throw new PixabayError(`not a Pixabay URL: ${url}`, { code: "bad_url", permanent: true });
  }
  return withApiCall(
    { provider: "pixabay", operation: "image/download", ...meta },
    async () => {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw httpError(res, "", "download");
      const mime = (res.headers?.get?.("content-type") ?? "").split(";")[0].trim();
      if (!mime.startsWith("image/")) {
        throw new PixabayError(`Pixabay download: not an image (${mime || "no type"})`, {
          code: "not_image",
        });
      }
      const data = Buffer.from(await res.arrayBuffer());
      if (data.length > MAX_BYTES) {
        throw new PixabayError("Pixabay download: file too large", { code: "too_large" });
      }
      return {
        result: { data, mime },
        httpStatus: res.status,
        usageRaw: { bytes: data.length },
      };
    },
    db,
  );
}
