// ⌘K search (ux-plan §2, M5 step 6d): pure helpers shared by the server
// search and the client palette. A query matches when every word appears,
// in any order, ignoring case and Polish diacritics ("zrodla" finds
// "Źródła"). No imports: safe in client components.

export const MIN_QUERY = 2;
export const MAX_QUERY = 100;
/** Top results per group. */
export const GROUP_LIMIT = 8;
const MAX_WORDS = 5;

// One letter in, one letter out, so positions in folded text match the original.
export const FOLD_FROM = "ąćęłńóśźż";
export const FOLD_TO = "acelnoszz";

/** Lower case without Polish diacritics; same length as the input. */
export function foldText(s) {
  let out = "";
  for (const ch of String(s ?? "")) {
    const lower = ch.toLowerCase();
    const one = lower.length === 1 ? lower : ch;
    const i = FOLD_FROM.indexOf(one);
    out += i === -1 ? one : FOLD_TO[i];
  }
  return out;
}

/** Trimmed, single-spaced, at most MAX_QUERY characters. */
export function normalizeQuery(q) {
  return String(q ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_QUERY);
}

/** The folded words of a query (at most MAX_WORDS). */
export function queryWords(q) {
  return foldText(normalizeQuery(q)).split(" ").filter(Boolean).slice(0, MAX_WORDS);
}

/** Escape LIKE wildcards (backslash is Postgres' default escape). */
export function escapeLike(s) {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Every word of the query appears in the text. */
export function matches(text, q) {
  const words = queryWords(q);
  if (!words.length) return false;
  const t = foldText(text);
  return words.every((w) => t.includes(w));
}

/** Where `w` starts a word of `t` (both folded), or -1. */
function wordStartIndex(t, w) {
  for (let i = t.indexOf(w); i !== -1; i = t.indexOf(w, i + 1)) {
    if (i === 0 || !/[\p{L}\p{N}]/u.test(t[i - 1])) return i;
  }
  return -1;
}

/**
 * Like `matches`, but every word must start a word of the text: page names
 * are short, and "anal" finding "Kanały" reads as noise (F38).
 */
export function matchesWordStart(text, q) {
  const words = queryWords(q);
  if (!words.length) return false;
  const t = foldText(text);
  return words.every((w) => wordStartIndex(t, w) !== -1);
}

/** Where the first query word sits in the text, for highlighting: [start, end] or null. */
export function matchRange(text, q) {
  const [w] = queryWords(q);
  if (!w) return null;
  const s = String(text ?? "");
  const folded = foldText(s);
  if (folded.length !== s.length) return null;
  const i = folded.indexOf(w);
  return i === -1 ? null : [i, i + w.length];
}

/**
 * Panel pages for the palette: every page when the query is empty,
 * else those whose name matches. pages: { key, label, match?, ... };
 * `match` (default: the label) can add the parent's name, so "analityka"
 * lists its sub-pages.
 */
export function matchPages(pages, q) {
  if (!normalizeQuery(q)) return pages;
  return pages.filter((p) => matchesWordStart(p.match ?? p.label, q)).slice(0, GROUP_LIMIT);
}

/** Sections of pages whose heading matches; none for an empty query. */
export function matchSections(sections, q) {
  if (!normalizeQuery(q)) return [];
  return sections.filter((s) => matchesWordStart(s.label, q)).slice(0, GROUP_LIMIT);
}
