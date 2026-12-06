// Loads the UBG text into Postgres (M6, D102). The eBible.org download is
// committed in data/bible/ and pinned by its sha256, so every database (dev,
// tests, the VPS) gets exactly the same text. Runs at worker start
// (`ensureBible`, a no-op once loaded) and as `npm run bible:load`.
//
// The text is stored unchanged (CC BY-ND 4.0): each line of polubg_vpl.txt
// is "BOOK C:V text"; only the line prefix and trailing whitespace go.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { and, eq } from "drizzle-orm";
import { bibleBooks, bibleTranslations, bibleVerses } from "../../db/schema/index.js";
import { readZipEntry } from "../zip.js";
import { BOOKS, BY_VPL } from "./books.js";

export const UBG = {
  code: "UBG",
  name: "Uwspółcześniona Biblia Gdańska",
  language: "pl",
  licence: "CC BY-ND 4.0",
  // PLAN.md "Hidden industry presets", word for word.
  creditLine:
    "Cytaty biblijne: Uwspółcześniona Biblia Gdańska, © 2018 Fundacja Wrota Nadziei (wrotanadziei.org), licencja CC BY-ND 4.0, źródło: eBible.org.",
  sourceUrl: "https://eBible.org/Scriptures/polubg_vpl.zip",
  file: fileURLToPath(new URL("../../../data/bible/polubg_vpl.zip", import.meta.url)),
  entry: "polubg_vpl.txt",
  sha256: "62dfc2c1f697d98f131c9832648777c4a63773dc0194b07eae951965a65d72ae",
  verses: 31102,
};

const LINE = /^([1-3A-Z]{3}) (\d{1,3}):(\d{1,3}) (.*)$/;

/** polubg_vpl.txt → `[{ osisBook, chapter, verse, text }]`. Throws on anything unexpected. */
export function parseVpl(text) {
  const out = [];
  const lines = String(text).replace(/^﻿/, "").split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    if (!line.trim()) continue;
    const m = LINE.exec(line);
    if (!m) throw new Error(`UBG line ${i + 1}: unexpected format`);
    const book = BY_VPL.get(m[1]);
    if (!book) throw new Error(`UBG line ${i + 1}: unknown book ${m[1]}`);
    const verseText = m[4].replace(/\s+$/, "");
    if (!verseText) throw new Error(`UBG line ${i + 1}: empty verse`);
    out.push({ osisBook: book.osis, chapter: Number(m[2]), verse: Number(m[3]), text: verseText });
  }
  return out;
}

/** The pinned download, checked. Returns `{ sha256, verses }`. */
export function readUbg(source = UBG) {
  const zip = readFileSync(source.file);
  const sha256 = createHash("sha256").update(zip).digest("hex");
  if (sha256 !== source.sha256) {
    throw new Error(`UBG download changed: sha256 ${sha256}, expected ${source.sha256}`);
  }
  const txt = readZipEntry(zip, source.entry);
  if (!txt) throw new Error(`UBG: ${source.entry} not in the zip`);
  const verses = parseVpl(txt.toString("utf8"));
  if (verses.length !== source.verses) {
    throw new Error(`UBG: ${verses.length} verses, expected ${source.verses}`);
  }
  return { sha256, verses };
}

/** Names and abbreviations corrected in books.js reach the rows (D12 check). */
async function syncBooks(db, code) {
  const rows = await db.select().from(bibleBooks).where(eq(bibleBooks.translationCode, code));
  for (const b of BOOKS) {
    const r = rows.find((x) => x.osisCode === b.osis);
    if (!r || (r.namePl === b.namePl && r.abbrevPl === b.abbrevPl)) continue;
    await db
      .update(bibleBooks)
      .set({ namePl: b.namePl, abbrevPl: b.abbrevPl })
      .where(and(eq(bibleBooks.translationCode, code), eq(bibleBooks.osisCode, b.osis)));
  }
}

/**
 * Load UBG unless this exact download is already loaded. Returns
 * `{ loaded: boolean, verses }`. One transaction: a half-loaded text is
 * never visible.
 */
export async function ensureBible(db, { source = UBG, log } = {}) {
  const [row] = await db
    .select()
    .from(bibleTranslations)
    .where(eq(bibleTranslations.code, source.code));
  if (row?.sourceSha256 === source.sha256 && row.loadedAt) {
    await syncBooks(db, source.code);
    return { loaded: false, verses: 0 };
  }

  const { sha256, verses } = readUbg(source);
  await db.transaction(async (tx) => {
    const values = {
      code: source.code,
      name: source.name,
      language: source.language,
      licence: source.licence,
      creditLine: source.creditLine,
      sourceUrl: source.sourceUrl,
      sourceSha256: sha256,
      loadedAt: null,
    };
    await tx
      .insert(bibleTranslations)
      .values(values)
      .onConflictDoUpdate({ target: bibleTranslations.code, set: values });
    await tx.delete(bibleVerses).where(eq(bibleVerses.translationCode, source.code));
    await tx.delete(bibleBooks).where(eq(bibleBooks.translationCode, source.code));
    await tx.insert(bibleBooks).values(
      BOOKS.map((b) => ({
        translationCode: source.code,
        osisCode: b.osis,
        position: b.position,
        namePl: b.namePl,
        abbrevPl: b.abbrevPl,
        abbrevSource: "ubg",
      })),
    );
    for (let i = 0; i < verses.length; i += 2000) {
      await tx
        .insert(bibleVerses)
        .values(verses.slice(i, i + 2000).map((v) => ({ translationCode: source.code, ...v })));
    }
    await tx
      .update(bibleTranslations)
      .set({ loadedAt: new Date() })
      .where(eq(bibleTranslations.code, source.code));
  });
  log?.info?.("bible loaded", { translation: source.code, verses: verses.length });
  return { loaded: true, verses: verses.length };
}
