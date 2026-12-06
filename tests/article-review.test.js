// Review screen, pure parts: the preview renderer (escaping, links, TK and
// verse chips), TK markers (D74), verse placeholder checks (D22), statuses,
// revision helpers (quota month, approval window, previous_article).
import { describe, expect, it } from "vitest";
import {
  brokenVerses,
  countWords,
  findTk,
  renderMarkdown,
  resolveTk,
} from "@/lib/articles/markdown.js";
import { approvalBlock, prepStep, tabOf } from "@/lib/articles/status.js";
import { lintShape } from "@/lib/articles/review.js";
import { periodOf, previousArticle, resumeDue, REVIEW_GRACE_MS } from "@/lib/articles/revision.js";
import { lintArticle } from "@/lib/gates.js";
import { goodArticle, lintCtx } from "./helpers/writer.js";

describe("renderMarkdown", () => {
  it("never renders raw HTML or unsafe links", () => {
    const html = renderMarkdown(
      '<script>alert(1)</script>\n\n[zły](javascript:alert(1)) [dobry](https://a.pl) <img src=x onerror="y">',
    );
    expect(html).not.toMatch(/<script|<img|javascript:/);
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain(
      '<a href="https://a.pl" target="_blank" rel="noopener noreferrer">dobry</a>',
    );
    expect(html).toContain("zły");
  });

  it("marks TK markers and shows verse placeholders as chips", () => {
    const html = renderMarkdown("Cena [TK: cena] zł. {{verse:John.3.16}} {{ref:Jan 3}}");
    expect(html).toContain('<mark class="tk" data-tk="[TK: cena]">[TK: cena]</mark>');
    expect(html).toContain('<span class="verse" data-verse="John.3.16" data-kind="verse">');
    expect(html).toContain('class="verse verse-broken"');
  });
});

describe("TK markers", () => {
  const version = {
    title: "Przegląd pieca",
    excerpt: "Od [TK: cena] zł.",
    bodyFormat: "markdown",
    bodyMarkdown:
      "**W skrócie:**\n\n- Kosztuje [TK: cena] zł.\n- Trwa godzinę.\n\n## Ile to kosztuje?\n\nCena to [TK: cena] zł. Dojazd [TK: dojazd] jest wliczony. Reszta zostaje.",
    faq: [{ question: "Ile to kosztuje?", answer: "Cena to [TK: cena] zł. Zadzwoń." }],
  };

  it("lists distinct markers in text order", () => {
    expect(findTk(version)).toEqual([
      { raw: "[TK: cena]", note: "cena" },
      { raw: "[TK: dojazd]", note: "dojazd" },
    ]);
    expect(findTk({ ...version, bodyFormat: "html" }).map((m) => m.raw)).toEqual(["[TK: cena]"]);
  });

  it("fills every copy, FAQ included", () => {
    const c = resolveTk(version, "[TK: cena]", "200");
    expect(c.excerpt).toBe("Od 200 zł.");
    expect(c.bodyMarkdown).not.toContain("[TK: cena]");
    expect(c.bodyMarkdown).toContain("Cena to 200 zł. Dojazd [TK: dojazd]");
    expect(c.faq[0].answer).toBe("Cena to 200 zł. Zadzwoń.");
    expect(c.title).toBeUndefined();
  });

  it("removes the sentence around a marker, and a list item left empty", () => {
    const c = resolveTk(version, "[TK: cena]", null);
    expect(c.bodyMarkdown).toBe(
      "**W skrócie:**\n\n- Trwa godzinę.\n\n## Ile to kosztuje?\n\nDojazd [TK: dojazd] jest wliczony. Reszta zostaje.",
    );
    expect(c.faq[0].answer).toBe("Zadzwoń.");
    expect(c.excerpt).toBe("Od zł.");
  });
});

describe("verse placeholders and word count", () => {
  it("finds malformed references and unclosed placeholders", () => {
    expect(brokenVerses("{{verse:John.3.16}} {{ref:Rom.8.28-30}} {{verse:1Cor.13.4}}")).toEqual([]);
    expect(brokenVerses("{{verse:Jan 3,16}} i {{ref:Ps.23")).toEqual([
      "{{verse:Jan 3,16}}",
      "{{ref:Ps.23",
    ]);
  });

  it("counts words like the writer does, roughly", () => {
    expect(countWords("## Nagłówek\n\nTo jest [link](https://a.pl) w tekście.")).toBe(6);
  });
});

describe("statuses", () => {
  it("maps statuses to tabs, steps and approval blocks", () => {
    expect(tabOf("in_review")).toBe("review");
    expect(tabOf("needs_review")).toBe("preparing");
    expect(tabOf("approved")).toBe("scheduled");
    expect(tabOf("unpublished")).toBe("published");
    expect([
      prepStep("researching", false),
      prepStep("writing", false),
      prepStep("writing", true),
    ]).toEqual([0, 1, 2]);
    expect(approvalBlock({ status: "in_review", gateStatus: "passed", tkCount: 0 })).toBeNull();
    expect(approvalBlock({ status: "in_review", gateStatus: "passed", tkCount: 2 })).toBe("tk");
    expect(approvalBlock({ status: "in_review", gateStatus: "blocked", tkCount: 0 })).toBe("gate");
    expect(approvalBlock({ status: "approved", gateStatus: "passed", tkCount: 0 })).toBe("status");
  });
});

describe("lintShape", () => {
  it("gives the lint gate the same result as the writer's JSON", () => {
    const g = goodArticle();
    const v = {
      title: g.title,
      slug: g.slug,
      metaTitle: g.meta_title,
      metaDescription: g.meta_description,
      excerpt: g.excerpt,
      bodyMarkdown: g.body_markdown,
      faq: g.faq,
      verseRefs: [],
    };
    expect(lintArticle(lintShape(v), lintCtx())).toEqual(lintArticle(g, lintCtx()));
  });
});

describe("revision helpers", () => {
  it("counts the quota month in the site's time zone", () => {
    // 23:30 UTC on 31 January is already 1 February in Warsaw.
    const at = new Date("2027-01-31T23:30:00Z");
    expect(periodOf("Europe/Warsaw", at)).toBe("2027-02-01");
    expect(periodOf("UTC", at)).toBe("2027-01-01");
  });

  it("resumes the window at the publish date, but never less than a day away", () => {
    const now = new Date("2027-01-10T12:00:00Z");
    const far = new Date("2027-01-14T08:00:00Z");
    const near = new Date("2027-01-10T18:00:00Z");
    expect(resumeDue({ publishAt: far, manual: false }, now)).toEqual(far);
    expect(resumeDue({ publishAt: near, manual: false }, now).getTime()).toBe(
      now.getTime() + REVIEW_GRACE_MS,
    );
    expect(resumeDue({ publishAt: far, manual: true }, now)).toBeNull();
  });

  it("gives the writer the version as its own output, without the old self-review", () => {
    const g = goodArticle();
    const prev = previousArticle(
      {
        title: "Nowy tytuł",
        slug: g.slug,
        metaTitle: g.meta_title,
        metaDescription: g.meta_description,
        excerpt: g.excerpt,
        authorWpUserId: 3,
        bodyMarkdown: "Tekst klienta.",
        faq: g.faq,
        newTagNames: ["nowy"],
        verseRefs: [],
        writerOutput: { ...g, self_review: [{ check: "tldr", pass: true }] },
      },
      { category: "Porady", tags: ["piec"] },
    );
    expect(prev).toMatchObject({
      title: "Nowy tytuł",
      body_markdown: "Tekst klienta.",
      author_wp_user_id: 3,
      category: "Porady",
      tags: ["piec", "nowy"],
      sources_cited: g.sources_cited,
    });
    expect(prev).not.toHaveProperty("self_review");
    expect(prev).not.toHaveProperty("quality_score");
  });
});
