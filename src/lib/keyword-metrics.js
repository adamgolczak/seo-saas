// How the panel reads DataForSEO keyword numbers (J.4, F13). Pure helpers,
// safe in server and client components.

/**
 * Phrases searched this often are "very general" (head phrases): a small
 * business site rarely reaches the top 10 for them. They get a tag in the
 * tables and don't count in the Przegląd demand figure (decided 2026-12-08).
 */
export const HEAD_VOLUME = 10_000;

/**
 * Keyword difficulty we can show. DataForSEO returns 0 when it has no
 * estimate (e.g. "wierze w boga", 49,500 searches/month, KD 0), so 0 counts
 * as unknown, like null.
 */
export function knownKd(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** A phrase too general for a small site (see HEAD_VOLUME). */
export function isHeadPhrase(searchVolume) {
  return searchVolume != null && Number(searchVolume) >= HEAD_VOLUME;
}
