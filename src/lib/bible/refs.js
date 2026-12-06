// Verse references and how filled verses look (M6, D106). Pure: no database,
// safe in client code and tests.
//
// A placeholder holds an OSIS reference: {{verse:John.3.16}} (quote) or
// {{ref:Rom.8.28-30}} (reference only). Accepted forms:
//   Book.C.V            John.3.16
//   Book.C.V-V2         Rom.8.28-30
//   Book.C.V-C2.V2      Rom.8.28-9.2
//   Book.C.V-Book.C2.V2 (full OSIS range, same book)
// Book codes go through `osisBook` (aliases such as Php or Psa are accepted).
//
// Shown as: „text” (J 3,16 UBG) for a quote, "J 3,16" for a reference.
// UBG marks words the translators added with [ ]; the printed Bible sets them
// in italics, so HTML shows them as <em> and plain text drops the brackets
// (as eBible's own SQL edition does). The words themselves never change.
import { BY_OSIS, osisBook } from "./books.js";

/** Most verses one placeholder may quote (a longer passage is a broken placeholder). */
export const MAX_RANGE_VERSES = 10;

const REF =
  /^([1-4]?[A-Za-z]{2,12})\.(\d{1,3})\.(\d{1,3})(?:-(?:([1-4]?[A-Za-z]{2,12})\.)?(\d{1,3})(?:\.(\d{1,3}))?)?$/;

/**
 * Parse a placeholder reference. Returns `{ book, c1, v1, c2, v2 }` (OSIS
 * book code, numbers) or null when it isn't a reference we can look up.
 */
export function parseRef(ref) {
  const m = REF.exec(String(ref ?? "").trim());
  if (!m) return null;
  const book = osisBook(m[1]);
  if (!book) return null;
  if (m[4] && osisBook(m[4]) !== book) return null;
  const c1 = Number(m[2]);
  const v1 = Number(m[3]);
  let c2 = c1;
  let v2 = v1;
  if (m[5] && m[6]) {
    c2 = Number(m[5]);
    v2 = Number(m[6]);
  } else if (m[5]) {
    // Book.C.V-V2, or Book.C.V-Book.C2 is not a verse range: only V2.
    if (m[4]) return null;
    v2 = Number(m[5]);
  }
  if (c1 < 1 || v1 < 1 || c2 < c1 || (c2 === c1 && v2 < v1)) return null;
  return { book, c1, v1, c2, v2 };
}

/** Polish reference for a parsed ref: "J 3,16", "Rz 8,28-30", "Rz 8,28–9,2". */
export function formatRefPl(p) {
  const abbrev = BY_OSIS.get(p.book)?.abbrevPl ?? p.book;
  let out = `${abbrev} ${p.c1},${p.v1}`;
  if (p.c2 !== p.c1) out += `–${p.c2},${p.v2}`;
  else if (p.v2 !== p.v1) out += `-${p.v2}`;
  return out;
}

const escapeHtml = (s) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** Verse text as HTML: escaped, [added words] in italics. */
export function verseTextHtml(text) {
  return escapeHtml(text).replace(/\[([^\[\]]*)\]/g, "<em>$1</em>");
}

/** Verse text as plain text: the [ ] around added words dropped. */
export function verseTextPlain(text) {
  return String(text).replace(/\[([^\[\]]*)\]/g, "$1");
}

/**
 * A resolved placeholder as plain text (titles, meta, FAQ in JSON-LD).
 * `entry`: `{ text, refPl }` from the verse lookup.
 */
export function verseToPlain(kind, entry, translation = "UBG") {
  if (kind === "ref") return entry.refPl;
  return `„${verseTextPlain(entry.text)}” (${entry.refPl} ${translation})`;
}

/** A resolved placeholder as HTML (inner part; the caller wraps it). */
export function verseToHtml(kind, entry, translation = "UBG") {
  if (kind === "ref") return escapeHtml(entry.refPl);
  return `„${verseTextHtml(entry.text)}” (${escapeHtml(entry.refPl)} ${escapeHtml(translation)})`;
}

const PLACEHOLDER = /\{\{(verse|ref):([^{}\n]*)\}\}/g;

/** Placeholders in some texts: `[{ kind, ref }]`, distinct, in order. */
export function placeholdersIn(texts) {
  const seen = new Map();
  for (const t of texts) {
    for (const m of String(t ?? "").matchAll(PLACEHOLDER)) {
      const ref = m[2].trim();
      const key = `${m[1]}:${ref}`;
      if (!seen.has(key)) seen.set(key, { kind: m[1], ref });
    }
  }
  return [...seen.values()];
}

/** Every text field of a version that can hold placeholders. */
export function versionTexts(version) {
  const out = [version.title, version.metaTitle, version.metaDescription, version.excerpt];
  out.push(version.bodyFormat === "html" ? version.bodyHtml : version.bodyMarkdown);
  for (const q of Array.isArray(version.faq) ? version.faq : []) out.push(q?.question, q?.answer);
  return out.filter((t) => typeof t === "string" && t);
}

/** Replace placeholders in plain text with their filled text (unknown refs stay). */
export function fillPlain(text, verses, translation = "UBG") {
  if (typeof text !== "string") return text;
  return text.replace(PLACEHOLDER, (raw, kind, ref) => {
    const entry = verses?.get(ref.trim());
    return entry ? verseToPlain(kind, entry, translation) : raw;
  });
}
