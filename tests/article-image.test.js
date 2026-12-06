// Featured image and article schema, pure parts: which searches run, the
// alt text, which hit is picked, the Pixabay URL guard, JSON-LD from a version.
import { describe, expect, it } from "vitest";
import { altTextFor, imageQueries, MAX_SEARCHES, pickHit } from "@/lib/articles/image.js";
import { isPixabayUrl, searchParams } from "@/lib/pixabay.js";
import { articleSchema, plainText, TOKENS } from "@/lib/jsonld.js";
import { pixabayHit } from "./helpers/writer.js";

describe("imageQueries", () => {
  it("writer's query, shorter versions down to two words, then the keyword in Polish", () => {
    const out = imageQueries(
      { image: { pixabay_query: "plumber fixing pipe" } },
      { primary_keyword: "hydraulik Poznań" },
    );
    expect(out).toEqual([
      { q: "plumber fixing pipe", lang: "en" },
      { q: "plumber fixing", lang: "en" },
      { q: "hydraulik Poznań", lang: "pl" },
    ]);
  });

  it("caps the searches and copes with a missing or one-word query", () => {
    const long = imageQueries(
      { image: { pixabay_query: "a b c d e f g" } },
      { primary_keyword: "x" },
    );
    expect(long).toHaveLength(MAX_SEARCHES);
    expect(imageQueries({ image: { pixabay_query: "boiler" } }, {})).toEqual([
      { q: "boiler", lang: "en" },
    ]);
    expect(imageQueries({}, { primary_keyword: "piec" })).toEqual([{ q: "piec", lang: "pl" }]);
    expect(imageQueries(null, null)).toEqual([]);
  });

  it("search parameters ask for wide landscape photos and cut q at 100 characters", () => {
    expect(searchParams("x".repeat(150), { lang: "pl" })).toMatchObject({
      q: "x".repeat(100),
      lang: "pl",
      image_type: "photo",
      orientation: "horizontal",
      min_width: 1200,
      safesearch: "true",
    });
  });
});

describe("altTextFor and pickHit", () => {
  it("uses the writer's alt text, tidied, cut at a word under 125 characters", () => {
    expect(
      altTextFor({ title: "T", writerOutput: { image: { alt_text: "  Piec \n gazowy " } } }),
    ).toBe("Piec gazowy");
    expect(altTextFor({ title: "Tytuł artykułu", writerOutput: {} })).toBe("Tytuł artykułu");
    const long = altTextFor({ writerOutput: { image: { alt_text: "słowo ".repeat(40) } } });
    expect(long.length).toBeLessThanOrEqual(125);
    expect(long.endsWith("słowo")).toBe(true);
  });

  it("picks the first downloadable hit not used on the site", () => {
    const hits = [pixabayHit(1), pixabayHit(2, { largeImageURL: undefined }), pixabayHit(3)];
    expect(pickHit(hits).id).toBe(1001);
    expect(pickHit(hits, new Set([1001])).id).toBe(1003);
    expect(pickHit(hits, new Set([1001, 1003]))).toBeNull();
    expect(pickHit(undefined)).toBeNull();
  });
});

describe("isPixabayUrl", () => {
  it("allows only https on pixabay.com and its subdomains", () => {
    expect(isPixabayUrl("https://pixabay.com/get/x_1280.jpg")).toBe(true);
    expect(isPixabayUrl("https://cdn.pixabay.com/photo/x.jpg")).toBe(true);
    expect(isPixabayUrl("http://pixabay.com/get/x.jpg")).toBe(false);
    expect(isPixabayUrl("https://pixabay.com.evil.pl/x.jpg")).toBe(false);
    expect(isPixabayUrl("https://evilpixabay.com/x.jpg")).toBe(false);
    expect(isPixabayUrl("http://169.254.169.254/")).toBe(false);
    expect(isPixabayUrl("nonsense")).toBe(false);
  });
});

describe("articleSchema", () => {
  const version = {
    title: "Przegląd pieca: kiedy i jak?",
    metaDescription: "Kiedy zrobić przegląd pieca.",
    faq: [
      {
        question: "Jak często robić **przegląd**?",
        answer: "Raz w roku, [zgodnie z prawem](https://www.gov.pl/x). To *ważne*.",
      },
      { question: "Pusta?", answer: "" },
    ],
  };
  const author = { name: "Jan Kowalski", roleText: "Serwisant", expertise: ["piece gazowe"] };

  it("builds Article, FAQPage and Person from the version and the site author", () => {
    const s = articleSchema({ version, author, keyword: "przegląd pieca" });
    expect(s.faq).toEqual([
      { question: "Jak często robić przegląd?", answer: "Raz w roku, zgodnie z prawem. To ważne." },
    ]);
    expect(s.author).toEqual({ jobTitle: "Serwisant", knowsAbout: ["piece gazowe"] });
    const graph = s.standalone["@graph"];
    const byType = Object.fromEntries(graph.map((n) => [n["@type"], n]));
    expect(byType.Article).toMatchObject({
      headline: version.title,
      description: version.metaDescription,
      inLanguage: "pl-PL",
      keywords: "przegląd pieca",
      author: { "@id": byType.Person["@id"] },
    });
    expect(byType.Person).toMatchObject({ name: "Jan Kowalski", jobTitle: "Serwisant" });
    expect(byType.FAQPage.mainEntity).toHaveLength(1);
    expect(byType.FAQPage.mainEntity[0].acceptedAnswer.text).toBe(
      "Raz w roku, zgodnie z prawem. To ważne.",
    );
    // Only known tokens are left for the plugin to fill.
    const tokens = JSON.stringify(s).match(/\{\{[a-z_]+\}\}/g);
    for (const t of tokens) expect(TOKENS).toContain(t);
  });

  it("without an author or a FAQ, leaves those nodes out", () => {
    const s = articleSchema({ version: { title: "T", faq: null } });
    const types = s.standalone["@graph"].map((n) => n["@type"]);
    expect(types).not.toContain("Person");
    expect(types).not.toContain("FAQPage");
    expect(s.author).toBeNull();
    expect(s.faq).toEqual([]);
  });

  it("plainText strips Markdown and keeps the words", () => {
    expect(plainText("**a** _b_ `c` [d](https://x.pl) ![e](y.png)\n f")).toBe("a b c d e f");
    expect(plainText("snake_case_word")).toBe("snake_case_word");
  });
});
