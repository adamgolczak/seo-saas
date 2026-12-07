// A small in-memory rate limit for public pages (review links, D108). One
// app process on one VPS (CLAUDE.md), so memory is enough; a restart only
// forgets the counts. Tokens are 256-bit random, so this is about noise and
// abuse of a leaked link, not guessing. Fixed windows per key.
const buckets = new Map();
const MAX_KEYS = 10_000;

/**
 * Count one hit for `key`; false once `limit` hits were counted in the
 * current window of `windowMs`.
 */
export function hit(key, { limit, windowMs, now = Date.now() } = {}) {
  let b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    if (buckets.size >= MAX_KEYS) {
      for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
      if (buckets.size >= MAX_KEYS) buckets.clear();
    }
    b = { count: 0, resetAt: now + windowMs };
    buckets.set(key, b);
  }
  b.count += 1;
  return b.count <= limit;
}

/** Forget all counts (tests). */
export function resetRateLimits() {
  buckets.clear();
}

/** The client's address from the proxy's headers (first X-Forwarded-For entry). */
export function clientIp(headers) {
  const fwd = headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return headers.get("x-real-ip") ?? "unknown";
}

// Review link page: views and actions per address and minute.
export const REVIEW_PAGE_LIMIT = { limit: 60, windowMs: 60_000 };
export const REVIEW_ACTION_LIMIT = { limit: 10, windowMs: 60_000 };
