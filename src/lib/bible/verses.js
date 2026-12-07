// Internal verse API (M6): placeholder references → exact text from
// `bible_verses` and the Polish reference. Text is returned as stored
// (unchanged, CC BY-ND); refs.js decides how it is shown.
import { and, eq, sql } from "drizzle-orm";
import { bibleTranslations, bibleVerses } from "../../db/schema/index.js";
import {
  MAX_RANGE_VERSES,
  formatRefPl,
  parseRef,
  placeholdersIn,
  verseTextHtml,
  versionTexts,
} from "./refs.js";

export const DEFAULT_TRANSLATION = "UBG";

/** The translation a site quotes (SCHEMA.md `sites.bible_translation_code`). */
export const translationOf = (site) => site?.bibleTranslationCode ?? DEFAULT_TRANSLATION;

/**
 * Look up references. Returns `{ verses, missing, translation }`:
 * `verses` Map(ref as written → { text, refPl, count }), `missing` the refs
 * that can't be quoted (bad shape, unknown book, a verse UBG doesn't have,
 * a gap in the range, or longer than MAX_RANGE_VERSES).
 */
export async function lookupRefs(db, refs, { translation = DEFAULT_TRANSLATION } = {}) {
  const verses = new Map();
  const missing = [];
  for (const ref of [...new Set(refs.map((r) => String(r).trim()))]) {
    const p = parseRef(ref);
    if (!p) {
      missing.push(ref);
      continue;
    }
    const rows = await db
      .select({ chapter: bibleVerses.chapter, verse: bibleVerses.verse, text: bibleVerses.text })
      .from(bibleVerses)
      .where(
        and(
          eq(bibleVerses.translationCode, translation),
          eq(bibleVerses.osisBook, p.book),
          sql`(${bibleVerses.chapter}, ${bibleVerses.verse}) >= (${p.c1}, ${p.v1})`,
          sql`(${bibleVerses.chapter}, ${bibleVerses.verse}) <= (${p.c2}, ${p.v2})`,
        ),
      )
      .orderBy(bibleVerses.chapter, bibleVerses.verse)
      .limit(MAX_RANGE_VERSES + 1);
    const first = rows[0];
    const last = rows.at(-1);
    const complete =
      rows.length > 0 &&
      rows.length <= MAX_RANGE_VERSES &&
      first.chapter === p.c1 &&
      first.verse === p.v1 &&
      last.chapter === p.c2 &&
      last.verse === p.v2 &&
      // No gap inside one chapter (a range across chapters starts at verse 1).
      rows.every(
        (r, i) =>
          i === 0 ||
          (r.chapter === rows[i - 1].chapter && r.verse === rows[i - 1].verse + 1) ||
          (r.chapter === rows[i - 1].chapter + 1 && r.verse === 1),
      );
    if (!complete) {
      missing.push(ref);
      continue;
    }
    verses.set(ref, {
      text: rows.map((r) => r.text).join(" "),
      refPl: formatRefPl(p),
      count: rows.length,
    });
  }
  return { verses, missing, translation };
}

/** Every placeholder of a version, looked up: `{ placeholders, verses, missing, translation }`. */
export async function lookupVersion(db, version, site) {
  const placeholders = version ? placeholdersIn(versionTexts(version)) : [];
  if (!placeholders.length) {
    return { placeholders, verses: new Map(), missing: [], translation: translationOf(site) };
  }
  const found = await lookupRefs(
    db,
    placeholders.map((p) => p.ref),
    { translation: translationOf(site) },
  );
  return { placeholders, ...found };
}

/** Same for Markdown text (the editor's save, a WordPress import). */
export async function lookupMarkdown(db, markdown, site) {
  return lookupVersion(db, { bodyFormat: "markdown", bodyMarkdown: markdown }, site);
}

/** The credit line of a translation (shown under every article that quotes it). */
export async function creditLine(db, translation = DEFAULT_TRANSLATION) {
  const [row] = await db
    .select({ creditLine: bibleTranslations.creditLine })
    .from(bibleTranslations)
    .where(eq(bibleTranslations.code, translation));
  return row?.creditLine ?? null;
}

/** The check failure for a well-formed reference UBG doesn't have (lint-messages: `verseMissing`). */
export const missingFailure = (p) =>
  `verse not found in the Bible text: {{${p.kind}:${p.ref}}}; use a reference that exists`;

/**
 * Failures for placeholders that look right but can't be filled (a verse
 * UBG doesn't have, a range too long). Badly formed ones are left to
 * `brokenVerses` and `lintArticle`. Returns `{ failures, lookup }`.
 */
export async function verseFailures(db, version, site) {
  const lookup = await lookupVersion(db, version, site);
  const missing = new Set(lookup.missing);
  const failures = lookup.placeholders
    .filter((p) => missing.has(p.ref) && parseRef(p.ref))
    .map(missingFailure);
  return { failures, lookup };
}

/**
 * What the editor shows on its verse chips (F17, F21), as plain JSON for a
 * client component: `{ translation, verses: { ref: { label, html } }, missing }`.
 */
export async function editorVerses(db, version, site) {
  const lookup = await lookupVersion(db, version, site);
  const verses = {};
  for (const [ref, e] of lookup.verses)
    verses[ref] = { label: e.refPl, html: verseTextHtml(e.text) };
  return { translation: lookup.translation, verses, missing: lookup.missing };
}
