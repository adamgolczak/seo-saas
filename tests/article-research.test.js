// Article research, pure parts: which pages are read and how the
// summarizer's reply becomes the writer's research pack (D18, D53).
import { describe, expect, it } from "vitest";
import {
  isOfficialHost,
  pickLinkedPages,
  pickSerpPages,
  publishedDate,
} from "@/lib/articles/pages.js";
import { buildPack, foldForMatch } from "@/lib/articles/research.js";

const top = (urls) => urls.map((url, i) => ({ position: i + 1, url, title: `T${i + 1}` }));

describe("pickSerpPages", () => {
  it("skips the own site, Google redirects, social, files and forbidden competitors", () => {
    const picked = pickSerpPages(
      top([
        "https://www.firma.pl/blog/piec",
        "https://www.google.com/goto?url=x",
        "https://www.youtube.com/watch?v=1",
        "https://gaz-serwis-kowalski.pl/oferta",
        "https://example.pl/raport.pdf",
        "https://poradnik.pl/przeglad-pieca",
        "https://www.gov.pl/web/przeglady",
        "https://poradnik.pl/przeglad-pieca/",
      ]),
      { siteUrl: "https://firma.pl", forbidden: ["Kowalski"] },
    );
    expect(picked.map((p) => p.url)).toEqual([
      "https://poradnik.pl/przeglad-pieca",
      "https://www.gov.pl/web/przeglady",
    ]);
  });

  it("stops at the limit, best position first", () => {
    const urls = Array.from({ length: 10 }, (_, i) => `https://s${i}.pl/a`);
    const picked = pickSerpPages(top(urls).reverse(), { siteUrl: "https://firma.pl", max: 3 });
    expect(picked.map((p) => p.position)).toEqual([1, 2, 3]);
  });
});

describe("pickLinkedPages", () => {
  it("keeps official deep links, most linked first, never homepages or already read pages", () => {
    const pages = [
      {
        url: "https://poradnik.pl/a",
        links: [
          { url: "https://isap.sejm.gov.pl/isap.nsf/DocDetails.xsp?id=WDU1", text: "ustawa" },
          { url: "https://www.gov.pl/", text: "gov" },
          { url: "https://poradnik.pl/b", text: "own" },
          { url: "https://stat.gov.pl/obszary/ludnosc", text: "GUS" },
          { url: "https://blog.pl/x", text: "blog" },
        ],
      },
      {
        url: "https://inny.pl/a",
        links: [
          { url: "https://stat.gov.pl/obszary/ludnosc", text: "GUS" },
          { url: "https://stat.gov.pl/obszary/ludnosc", text: "GUS again" },
          { url: "https://www.gov.pl/web/przeglady", text: "already read" },
        ],
      },
    ];
    const linked = pickLinkedPages(pages, {
      siteUrl: "https://firma.pl",
      exclude: ["https://gov.pl/web/przeglady"],
    });
    expect(linked.map((l) => [l.url, l.count])).toEqual([
      ["https://stat.gov.pl/obszary/ludnosc", 2],
      ["https://isap.sejm.gov.pl/isap.nsf/DocDetails.xsp?id=WDU1", 1],
    ]);
  });

  it("knows official hosts", () => {
    expect(isOfficialHost("stat.gov.pl")).toBe(true);
    expect(isOfficialHost("ec.europa.eu")).toBe(true);
    expect(isOfficialHost("www.uj.edu.pl")).toBe(true);
    expect(isOfficialHost("gov.pl.example.com")).toBe(false);
    expect(isOfficialHost("blog.pl")).toBe(false);
  });
});

describe("publishedDate", () => {
  it("reads meta tags, JSON-LD and <time>", () => {
    expect(
      publishedDate('<meta property="article:published_time" content="2025-03-04T10:00:00+01:00">'),
    ).toBe("2025-03-04");
    expect(publishedDate('<script>{"datePublished":"2024-11-02"}</script>')).toBe("2024-11-02");
    expect(publishedDate('<time datetime="2023-01-15">15 stycznia</time>')).toBe("2023-01-15");
    expect(publishedDate("<p>no date</p>")).toBeNull();
  });
});

describe("buildPack", () => {
  const pages = [
    {
      page_id: "p1",
      origin: "customer_text",
      url: null,
      title: "Notatka",
      text: "Nasz serwis działa od 2005 roku.",
    },
    {
      page_id: "p2",
      origin: "serp",
      url: "https://www.gov.pl/web/przeglady",
      title: "Przeglądy",
      text: "Przegląd instalacji gazowej\n\ntrzeba robić co najmniej raz w roku, zgodnie z „Prawem budowlanym”.",
    },
    {
      page_id: "p3",
      origin: "serp",
      url: "https://poradnik.pl/a",
      title: "Poradnik",
      text: "Piec warto czyścić jesienią.",
    },
  ];

  it("keeps only facts whose quote is on the page, fetched URLs, customer sources first", () => {
    const reply = {
      serp_notes: " Notes. ",
      sources: [
        {
          page_id: "p2",
          url: "https://evil.example/model-typed-url",
          title: "Przeglądy instalacji",
          rank: 1,
          summary: "Obowiązek przeglądów.",
          key_facts: [
            {
              fact: "Przegląd instalacji gazowej trzeba robić co najmniej raz w roku.",
              // Different whitespace and quote marks still match.
              quote:
                'Przegląd instalacji gazowej trzeba robić co najmniej raz w roku, zgodnie z "Prawem budowlanym"',
            },
            { fact: "Kara wynosi 5000 zł.", quote: "kara wynosi 5000 zł" },
          ],
        },
        {
          page_id: "p3",
          rank: 4,
          summary: "x",
          key_facts: [{ fact: "Piec czyści się latem.", quote: "Piec czyści się latem." }],
        },
        { page_id: "p1", rank: 2, summary: "Od 2005.", key_facts: [] },
        { page_id: "p9", key_facts: [] },
      ],
      rejected: [{ page_id: "p4", reason: "competitor" }],
    };
    const pack = buildPack(reply, pages);
    expect(pack.research.serp_notes).toBe("Notes.");
    expect(pack.research.sources).toEqual([
      { id: "s1", url: null, title: "Notatka", summary: "Od 2005.", key_facts: [] },
      {
        id: "s2",
        url: "https://www.gov.pl/web/przeglady",
        title: "Przeglądy instalacji",
        summary: "Obowiązek przeglądów.",
        key_facts: ["Przegląd instalacji gazowej trzeba robić co najmniej raz w roku."],
      },
    ]);
    expect(pack.dropped.map((d) => [d.page_id, d.reason])).toEqual([
      ["p2", "quote_not_found"],
      ["p3", "quote_not_found"],
      ["p3", "no_facts"],
      ["p9", "unknown_page"],
    ]);
    expect(pack.sourceMeta.map((m) => m.origin)).toEqual(["customer_text", "serp"]);
    expect(pack.rejected).toEqual([{ page_id: "p4", reason: "competitor" }]);
  });

  it("survives a malformed reply", () => {
    expect(buildPack(null, pages).research).toEqual({ serp_notes: "", sources: [] });
  });

  it("folds quotes, dashes and spaces", () => {
    expect(foldForMatch("„Ala”  ma kota – i psa")).toBe('"ala" ma kota - i psa');
  });
});
