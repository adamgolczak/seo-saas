// "Artykuł z Twoich materiałów" (D78, D79), pure parts: link checks, the
// planner's material-mode reply, the pick, reuse of bought data, and how the
// material links pass the unchanged lint gate (lint integration).
import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import {
  MaterialError,
  cleanLinks,
  cleanMaterialText,
  fileToText,
  manualExtras,
  materialLinkFailures,
  pickOf,
  readMaterialTopics,
  seedRow,
  withMaterialLinks,
  writerMaterial,
} from "@/lib/planning/material.js";
import { lintArticle } from "@/lib/gates.js";
import { goodArticle, lintCtx } from "./helpers/writer.js";

const SITE = "https://www.kosciol.pl";
const code = (fn) => {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(MaterialError);
    return err.code;
  }
  return null;
};

describe("cleanLinks", () => {
  it("keeps links on the site's own domain and its subdomains, skips empty rows", () => {
    expect(
      cleanLinks(
        [
          { url: "https://kosciol.pl/kazania/", description: " nagranie   kazania " },
          { url: "", description: "" },
          { url: "https://media.kosciol.pl/seria", description: "cykl kazań" },
          { url: "https://kosciol.pl/kazania", description: "to samo" },
        ],
        SITE,
      ),
    ).toEqual([
      { url: "https://kosciol.pl/kazania/", description: "nagranie kazania" },
      { url: "https://media.kosciol.pl/seria", description: "cykl kazań" },
    ]);
  });

  it("refuses other sites, bad URLs, missing descriptions and more than 3 links", () => {
    expect(
      code(() => cleanLinks([{ url: "https://youtube.com/x", description: "film" }], SITE)),
    ).toBe("link_not_own_site");
    expect(
      code(() => cleanLinks([{ url: "https://notkosciol.pl/x", description: "abc" }], SITE)),
    ).toBe("link_not_own_site");
    expect(code(() => cleanLinks([{ url: "javascript:alert(1)", description: "abc" }], SITE))).toBe(
      "link_invalid",
    );
    expect(code(() => cleanLinks([{ url: "https://kosciol.pl/a", description: "" }], SITE))).toBe(
      "link_description",
    );
    const four = [1, 2, 3, 4].map((i) => ({
      url: `https://kosciol.pl/${i}`,
      description: `link ${i}`,
    }));
    expect(code(() => cleanLinks(four, SITE))).toBe("too_many_links");
  });

  it("skips rows left at the pre-filled https://host/ and names the row of an error", () => {
    expect(
      cleanLinks(
        [
          { url: "https://kosciol.pl/", description: "" },
          { url: "https://", description: " " },
          { url: "https://kosciol.pl/", description: "strona główna" },
        ],
        SITE,
      ),
    ).toEqual([{ url: "https://kosciol.pl/", description: "strona główna" }]);
    const err = (rows) => {
      try {
        cleanLinks(rows, SITE);
      } catch (e) {
        return { code: e.code, row: e.row };
      }
      return null;
    };
    expect(
      err([
        { url: "https://kosciol.pl/", description: "" },
        { url: "https://kosciol.pl/a", description: "ab" },
      ]),
    ).toEqual({ code: "link_description", row: 1 });
    expect(err([{ url: "https://", description: "nagranie" }])).toEqual({
      code: "link_invalid",
      row: 0,
    });
  });
});

describe("material text and files", () => {
  it("cleans line ends, control characters and long blank runs", () => {
    expect(cleanMaterialText("﻿a\r\nb \t\r\n\n\n\nc\u0007")).toBe("a\nb\n\nc");
  });

  it("reads .txt and .docx files and refuses other types", async () => {
    const txt = await fileToText({
      name: "notatki.TXT",
      type: "text/plain",
      bytes: new TextEncoder().encode("Łaska\r\nBoża"),
    });
    expect(txt).toEqual({ text: "Łaska\nBoża", truncated: false });

    const zip = new JSZip();
    zip.file(
      "[Content_Types].xml",
      '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    );
    zip.file(
      "_rels/.rels",
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    );
    zip.file(
      "word/document.xml",
      '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Pierwszy punkt kazania</w:t></w:r></w:p><w:p><w:r><w:t>Drugi punkt</w:t></w:r></w:p></w:body></w:document>',
    );
    const bytes = await zip.generateAsync({ type: "uint8array" });
    const docx = await fileToText({ name: "kazanie.docx", type: "", bytes });
    expect(docx.text).toBe("Pierwszy punkt kazania\n\nDrugi punkt");

    await expect(
      fileToText({ name: "a.pdf", type: "application/pdf", bytes }),
    ).rejects.toMatchObject({
      code: "file_type",
    });
    await expect(
      fileToText({ name: "zly.docx", type: "", bytes: new TextEncoder().encode("nie zip") }),
    ).rejects.toMatchObject({ code: "file_unreadable" });
  });
});

describe("readMaterialTopics", () => {
  const topic = (kw, over = {}) => ({
    primary_keyword: kw,
    title: `${kw}: tytuł`,
    angle: "Kąt.",
    target_word_count: 900,
    clash: null,
    ...over,
  });

  it("accepts 3 topics, holds the word count to 600–1800 and replaces em dashes", () => {
    const { topics, failures } = readMaterialTopics({
      topics: [
        topic("jak się modlić", { title: "Jak się modlić — prosto" }),
        topic("modlitwa za kogoś", { target_word_count: 4000 }),
        topic("codzienna modlitwa", { target_word_count: "x" }),
      ],
    });
    expect(failures).toEqual([]);
    expect(topics.map((t) => t.target_word_count)).toEqual([900, 1800, 1000]);
    expect(topics[0].title).toBe("Jak się modlić – prosto");
  });

  it("asks again for one-word phrases, duplicates and short lists", () => {
    const out = readMaterialTopics({
      topics: [topic("modlitwa"), topic("jak się modlić"), topic("Jak się modlić")],
    });
    expect(out.topics).toHaveLength(1);
    expect(out.failures).toEqual(["topics[0].primary_keyword must be a 2 to 8 word search phrase"]);
    expect(readMaterialTopics({ nope: 1 }).failures).toEqual(['reply needs a "topics" array']);
    expect(readMaterialTopics({ topics: [topic("jak się modlić")] }).failures).toEqual([
      "return exactly 3 topics with different phrases",
    ]);
  });
});

describe("the pick and the manual planner", () => {
  const material = {
    notes: "Dla nowych osób.",
    sourceMode: "only_mine",
    text: "Treść",
    links: [{ url: "https://kosciol.pl/k", description: "nagranie kazania" }],
    suggestions: [
      {
        primary_keyword: "jak się modlić",
        title: "Jak się modlić, gdy brakuje słów?",
        angle: "Trzy kroki z kazania.",
        target_word_count: 1100,
        research: { keyword_data: [{ keyword: "jak się modlić", search_volume: 1900 }] },
      },
    ],
  };

  it("takes a suggestion by index or an own title", () => {
    expect(pickOf(material, { index: "0" })).toEqual({
      index: 0,
      title: "Jak się modlić, gdy brakuje słów?",
      keyword: "jak się modlić",
      angle: "Trzy kroki z kazania.",
      target_word_count: 1100,
    });
    expect(pickOf(material, { index: null, title: "  Mój tytuł ", keyword: "" })).toMatchObject({
      index: null,
      title: "Mój tytuł",
      keyword: null,
    });
    expect(code(() => pickOf(material, { index: 5 }))).toBe("bad_request");
    expect(code(() => pickOf(material, { index: null, title: "a" }))).toBe("title_required");
  });

  it("reuses the bought data only for the picked phrase", () => {
    const picked = { ...material, pick: pickOf(material, { index: 0 }) };
    expect(manualExtras(picked, "Jak się modlić")).toEqual({
      notes: "Trzy kroki z kazania.",
      target_word_count: 1100,
      research: material.suggestions[0].research,
    });
    // The keyword was changed later: buy fresh data.
    expect(manualExtras(picked, "modlitwa za kogoś").research).toBeNull();
    const own = { ...material, pick: pickOf(material, { index: null, title: "Mój tytuł" }) };
    expect(manualExtras(own, "Mój tytuł")).toEqual({
      notes: null,
      target_word_count: null,
      research: null,
    });
    expect(manualExtras(null, "x")).toBeNull();
    expect(seedRow("JAK SIĘ MODLIĆ", material.suggestions[0].research).search_volume).toBe(1900);
  });

  it("gives the writer the text, the links and the only-material flag", () => {
    expect(writerMaterial(material)).toEqual({
      text: "Treść",
      links: [{ url: "https://kosciol.pl/k", description: "nagranie kazania" }],
      only_material: true,
    });
    expect(writerMaterial(null)).toBeNull();
  });
});

describe("material links and the lint gate (lint-article.mjs unchanged)", () => {
  const LINK = "https://firma.pl/nagrania/kazanie-1";
  const material = { links: [{ url: LINK, description: "nagranie kazania" }] };
  const withLink = (times = 1) => {
    const a = goodArticle();
    const line = `Całe kazanie znajdziesz w [nagraniu kazania](${LINK}).`;
    a.body_markdown = a.body_markdown.replace(
      "## Podsumowanie\n\nRegularny przegląd to spokój na całą zimę.",
      `## Podsumowanie\n\nRegularny przegląd to spokój na całą zimę. ${Array(times).fill(line).join(" ")}`,
    );
    return a;
  };

  it("puts the material links first in the internal targets, without duplicates", () => {
    const targets = [
      { url: `${LINK}/`, title: "Kazanie", topic: null },
      { url: "https://firma.pl/a", title: "A", topic: null },
      { url: "https://firma.pl/b", title: "B", topic: null },
    ];
    expect(withMaterialLinks(targets, material, 2).map((t) => t.url)).toEqual([
      LINK,
      "https://firma.pl/a",
    ]);
    expect(withMaterialLinks(targets, null, 15)).toEqual(targets);
  });

  it("lintArticle allows a material link only because it is an internal target", () => {
    const article = withLink();
    const plain = lintArticle(article, lintCtx());
    expect(plain.failures).toContain(`link not in sources, internal targets or CTA: ${LINK}`);
    const ctx = lintCtx({ internalLinkTargets: withMaterialLinks([], material, 15) });
    expect(lintArticle(article, ctx).ok).toBe(true);
    expect(materialLinkFailures(article, material)).toEqual([]);
  });

  it("counts material links towards the 3 to 5 internal links", () => {
    const three = {
      links: [1, 2, 3].map((i) => ({
        url: `https://firma.pl/m${i}`,
        description: `materiał ${i}`,
      })),
    };
    const targets = withMaterialLinks(
      [
        { url: "https://firma.pl/x", title: "X", topic: null },
        { url: "https://firma.pl/y", title: "Y", topic: null },
        { url: "https://firma.pl/z", title: "Z", topic: null },
      ],
      three,
      15,
    );
    const a = goodArticle();
    a.body_markdown += `\n\nZobacz [materiał pierwszy](https://firma.pl/m1), [materiał drugi](https://firma.pl/m2) i [materiał trzeci](https://firma.pl/m3).`;
    expect(lintArticle(a, lintCtx({ internalLinkTargets: targets })).ok).toBe(true);
    expect(materialLinkFailures(a, three)).toEqual([]);
  });

  it("reports a missing or repeated material link in lint's words", () => {
    expect(materialLinkFailures(goodArticle(), material)).toEqual([
      `material link missing (link it once): ${LINK}`,
    ]);
    expect(materialLinkFailures(withLink(2), material)).toEqual([
      `material link used 2 times (once only): ${LINK}`,
    ]);
    expect(materialLinkFailures(goodArticle(), { links: [] })).toEqual([]);
  });
});
