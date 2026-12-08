// The article editor's pure parts: the Markdown round trip through the
// Tiptap schema (D73), slugs, which fields a save changes, and the Polish
// keys for lint findings.
import { describe, expect, it } from "vitest";
import { markdownManager } from "@/lib/articles/editor-schema.js";
import { editorChanges, slugify } from "@/lib/articles/editor.js";
import { lintMessage, lintMessages } from "@/lib/articles/lint-messages.js";
import { renderMarkdown } from "@/lib/articles/markdown.js";
import { goodArticle } from "./helpers/writer.js";

const roundTrip = (md) => {
  const m = markdownManager();
  return m.serialize(m.parse(md));
};

describe("Markdown round trip (D73)", () => {
  it("saves an unedited writer article back to the same Markdown", () => {
    const body = goodArticle().body_markdown;
    expect(roundTrip(body)).toBe(body);
  });

  it("keeps verse placeholders, [TK] markers, quotes, lists and links byte for byte", () => {
    const body = [
      "**W skrócie:**",
      "",
      "- Punkt **ważny** z [linkiem](/kontakt)",
      "  - zagnieżdżony",
      "- drugi z {{verse:Ps.119.105}}",
      "",
      "Akapit z {{ref:Rom.8.28-30}} i ceną [TK: cena przeglądu] zł oraz *kursywą*.",
      "",
      "## Pytanie z [TK: nazwa firmy]?",
      "",
      '> Cytat z [linkiem](https://example.pl "tytuł").',
      "",
      "1. Jeden",
      "2. Dwa",
      "",
      "### Podsekcja",
      "",
      "Linia pierwsza  ",
      "linia druga",
    ].join("\n");
    expect(roundTrip(body)).toBe(body);
  });

  it("keeps a broken placeholder as a chip, so the save message can name it", () => {
    const m = markdownManager();
    const doc = m.parse("Zdanie z {{verse:zly ref}}.");
    const chip = doc.content[0].content.find((n) => n.type === "verse");
    expect(chip.attrs).toEqual({ kind: "verse", ref: "zly ref" });
    expect(m.serialize(doc)).toBe("Zdanie z {{verse:zly ref}}.");
  });

  it("changes tables and escapes only in ways that read the same", () => {
    const samples = [
      "Tekst.\n\n| Usługa | Cena |\n| --- | --- |\n| Przegląd | 200 zł |\n\nKoniec.",
      "Tekst z * gwiazdką, a_b_c, __pogrubieniem__ & 50% <b>znak</b>.",
      "1) Lista\n2) Dwa\n\nKoniec [TK: bez nawiasu",
    ];
    for (const s of samples) expect(renderMarkdown(roundTrip(s))).toBe(renderMarkdown(s));
  });
});

describe("slugify", () => {
  it("turns Polish text into lowercase ASCII words joined by hyphens", () => {
    expect(slugify("Przegląd pieca: ile kosztuje w Łodzi?")).toBe(
      "przeglad-pieca-ile-kosztuje-w-lodzi",
    );
    expect(slugify("  Źródło ŻÓŁTE -- ćma ")).toBe("zrodlo-zolte-cma");
    expect(slugify("!!!")).toBe("");
  });
});

describe("editorChanges", () => {
  const base = {
    title: "Stary",
    slug: "stary-tytul",
    metaTitle: "Meta",
    metaDescription: null,
    excerpt: null,
    faq: [{ question: "P?", answer: "O." }],
    categoryWpTermId: null,
    newCategoryName: "Porady",
    tagWpTermIds: [7],
    newTagNames: [],
    authorWpUserId: 3,
    bodyFormat: "markdown",
    bodyMarkdown: "Tekst.",
  };
  const options = {
    categories: [{ id: 5, name: "Serwis" }],
    tags: [
      { id: 7, name: "piec" },
      { id: 8, name: "Gaz" },
    ],
    authors: [{ id: 3, name: "Anna" }],
  };

  it("returns only what differs, and slugifies the slug", () => {
    expect(editorChanges(base, { title: "Stary", slug: "Nowy Ślad" }, options)).toEqual({
      slug: "nowy-slad",
    });
    expect(editorChanges(base, { slug: "" }, options)).toEqual({ slug: "stary" });
  });

  it("matches typed tags to WordPress tags and drops the proposed category on a pick", () => {
    expect(
      editorChanges(base, { tagWpTermIds: [7], newTagNames: ["gaz", "Kominy", "kominy"] }, options),
    ).toEqual({ tagWpTermIds: [7, 8], newTagNames: ["Kominy"] });
    expect(editorChanges(base, { categoryWpTermId: 5 }, options)).toEqual({
      categoryWpTermId: 5,
      newCategoryName: null,
    });
  });

  it("keeps a typed new category, and maps a typed existing name to its term", () => {
    expect(editorChanges(base, { newCategoryName: " Kominy " }, options)).toEqual({
      newCategoryName: "Kominy",
    });
    expect(
      editorChanges(base, { categoryWpTermId: null, newCategoryName: "serwis" }, options),
    ).toEqual({ categoryWpTermId: 5, newCategoryName: null });
  });

  it("refuses another site's terms, unknown authors, half FAQ items and an empty body", () => {
    expect(() => editorChanges(base, { categoryWpTermId: 99 }, options)).toThrow("bad_term");
    expect(() => editorChanges(base, { tagWpTermIds: [99] }, options)).toThrow("bad_term");
    expect(() => editorChanges(base, { authorWpUserId: 9 }, options)).toThrow("bad_author");
    expect(() => editorChanges(base, { faq: [{ question: "P?", answer: "" }] }, options)).toThrow(
      "faq_incomplete",
    );
    expect(() => editorChanges(base, { bodyMarkdown: " \n " }, options)).toThrow("empty_body");
  });

  it("ignores the body of a WordPress HTML version (D29)", () => {
    const html = { ...base, bodyFormat: "html", bodyMarkdown: null, bodyHtml: "<p>x</p>" };
    expect(editorChanges(html, { bodyMarkdown: "Nowy", title: "Nowy" }, options)).toEqual({
      title: "Nowy",
    });
  });
});

describe("lint messages", () => {
  it("maps findings to message keys and hides the ones not about the text", () => {
    expect(lintMessage("meta_description length 90 (120 to 160)")).toEqual({
      key: "metaDescription",
      values: { count: 90 },
    });
    expect(lintMessage('banned phrase: "w dzisiejszych czasach"')).toEqual({
      key: "banned",
      values: { phrase: "w dzisiejszych czasach" },
    });
    expect(lintMessage("preset requires requires_manual_approval: true")).toBeNull();
    expect(lintMessage("something new")).toEqual({
      key: "other",
      values: { text: "something new" },
    });
    expect(
      lintMessages({
        failures: ["Three Kings: keyword missing from title"],
        warnings: ["no table; fine only if nothing in the topic fits a grid", "1 [TK] marker(s) x"],
      }),
    ).toEqual([
      { key: "keywordTitle", values: {} },
      { key: "tk", values: { count: 1 } },
    ]);
  });
});
