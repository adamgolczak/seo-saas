// Bible text (SCHEMA.md §10). Loaded in M6; text stored unchanged (CC BY-ND).
import { pgTable, primaryKey, smallint, text } from "drizzle-orm/pg-core";
import { inCheck, tstz } from "./_helpers.js";

export const bibleTranslations = pgTable("bible_translations", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  language: text("language").notNull(),
  licence: text("licence").notNull(),
  creditLine: text("credit_line").notNull(),
  sourceUrl: text("source_url").notNull(),
  sourceSha256: text("source_sha256"),
  loadedAt: tstz("loaded_at"),
});

export const bibleBooks = pgTable(
  "bible_books",
  {
    translationCode: text("translation_code")
      .notNull()
      .references(() => bibleTranslations.code, { onDelete: "restrict" }),
    osisCode: text("osis_code").notNull(),
    position: smallint("position").notNull(),
    namePl: text("name_pl").notNull(),
    abbrevPl: text("abbrev_pl").notNull(),
    abbrevSource: text("abbrev_source").notNull(),
    checkedAt: tstz("checked_at"),
  },
  (t) => [
    primaryKey({ columns: [t.translationCode, t.osisCode] }),
    inCheck("bible_books_abbrev_source_check", t.abbrevSource, ["ubg", "standard"]),
  ],
);

export const bibleVerses = pgTable(
  "bible_verses",
  {
    translationCode: text("translation_code").notNull(),
    osisBook: text("osis_book").notNull(),
    chapter: smallint("chapter").notNull(),
    verse: smallint("verse").notNull(),
    text: text("text").notNull(),
  },
  (t) => [primaryKey({ columns: [t.translationCode, t.osisBook, t.chapter, t.verse] })],
);
