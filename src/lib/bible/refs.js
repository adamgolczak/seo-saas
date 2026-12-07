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
import { BOOKS, BY_OSIS, osisBook } from "./books.js";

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

// --- Polish input (the editor's "Werset" field, F18) ---

/** Lowercase, no diacritics (ł too), no dots. */
const fold = (s) =>
  String(s)
    .toLowerCase()
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\./g, " ");

/** A book as typed → its lookup key: "I Kor", "1 kor", "1Kor" → "1kor". */
function bookKey(text) {
  let s = fold(text).replace(/\s+/g, " ").trim();
  s = s.replace(/^(i{1,3}) (?=\S)/, (_, r) => String(r.length));
  s = s.replace(/^(\d ?)?(ksiega|ewangelia|list do|list) /, "$1");
  return s.replace(/\s+/g, "");
}

// Polish book names and abbreviations → OSIS: UBG's abbreviation ("1Kor"),
// its name without "Księga", "Ewangelia", "List do" ("1koryntian", "jana",
// "rodzaju"), plus the usual alternatives from other Polish Bibles.
const PL_BOOKS = (() => {
  const map = new Map();
  for (const b of BOOKS) {
    map.set(bookKey(b.abbrevPl), b.osis);
    map.set(bookKey(b.namePl), b.osis);
  }
  const extra = {
    rodz: "Gen",
    wyj: "Exod",
    kapl: "Lev",
    liczb: "Num",
    joz: "Josh",
    sedz: "Judg",
    hiob: "Job",
    hi: "Job",
    psalm: "Ps",
    psalmy: "Ps",
    przyp: "Prov",
    koh: "Eccl",
    kazn: "Eccl",
    pnp: "Song",
    iz: "Isa",
    jer: "Jer",
    lam: "Lam",
    ez: "Ezek",
    dan: "Dan",
    mat: "Matt",
    mar: "Mark",
    luk: "Luke",
    jan: "John",
    dzieje: "Acts",
    rzym: "Rom",
    gal: "Gal",
    efez: "Eph",
    fil: "Phil",
    flp: "Phil",
    kol: "Col",
    hebr: "Heb",
    jak: "Jas",
    "1jan": "1John",
    "2jan": "2John",
    "3jan": "3John",
    "1pt": "1Pet",
    "2pt": "2Pet",
    "1piotra": "1Pet",
    "2piotra": "2Pet",
    judy: "Jude",
    ap: "Rev",
    apokalipsa: "Rev",
    objawienie: "Rev",
  };
  for (const [k, v] of Object.entries(extra)) if (!map.has(k)) map.set(k, v);
  return map;
})();

const PL_REF =
  /^(.+?)\s*(\d{1,3})\s*[,:]\s*(\d{1,3})(?:\s*[-–—]\s*(\d{1,3})(?:\s*[,:]\s*(\d{1,3}))?)?\s*$/;

/**
 * A reference typed by a person ("J 3,16", "1 Kor 13,4-7", "Rz 8,28–9,2",
 * "Jana 3:16", or OSIS itself) → the OSIS reference for a placeholder
 * ("John.3.16"), or null when it isn't a verse reference we can read.
 */
export function osisFromPl(input) {
  const text = String(input ?? "").trim();
  if (!text || text.length > 80) return null;
  const direct = parseRef(text);
  if (direct) return osisOf(direct);
  const m = PL_REF.exec(text);
  if (!m) return null;
  const key = bookKey(m[1]);
  const book = PL_BOOKS.get(key) ?? osisBook(key);
  if (!book) return null;
  let ref = `${book}.${Number(m[2])}.${Number(m[3])}`;
  if (m[4] && m[5]) ref += `-${Number(m[4])}.${Number(m[5])}`;
  else if (m[4]) ref += `-${Number(m[4])}`;
  const p = parseRef(ref);
  return p ? osisOf(p) : null;
}

/** OSIS reference of a parsed ref (canonical book code). */
export function osisOf(p) {
  let out = `${p.book}.${p.c1}.${p.v1}`;
  if (p.c2 !== p.c1) out += `-${p.c2}.${p.v2}`;
  else if (p.v2 !== p.v1) out += `-${p.v2}`;
  return out;
}

/**
 * How a placeholder reference reads for a person: "J 3,16" when it parses,
 * else the text as written (a broken one), never the {{…}} syntax.
 */
export function refLabel(ref) {
  const p = parseRef(ref);
  return p ? formatRefPl(p) : String(ref ?? "").trim();
}

/**
 * A broken placeholder as the save and the check report it ("{{verse:X}}",
 * "{{verse:John.3" left open, or "verse not found …: {{ref:X}}; …") →
 * `{ kind, ref, label, closed }` for messages and "Pokaż w tekście".
 */
export function describePlaceholder(text) {
  const s = String(text ?? "");
  // lintArticle writes "{{…:ref}}" when it doesn't say which kind.
  const m = /\{\{(verse|ref|…)(?::([^{}\n]*))?(\}\})?/.exec(s);
  if (!m) return { kind: "verse", ref: s, label: s, closed: false };
  const ref = (m[2] ?? "").trim();
  const kind = m[1] === "ref" ? "ref" : "verse";
  return { kind, ref, label: refLabel(ref) || m[0], closed: Boolean(m[3]), raw: m[0] };
}
