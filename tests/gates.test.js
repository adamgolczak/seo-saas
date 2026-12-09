// Smoke tests: the app imports the gate scripts from skills/ unchanged and
// they behave as expected on a known-good and a known-bad input.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { lintArticle, checkPlan, queryKey } from "@/lib/gates.js";
import * as lintModule from "../skills/content-writer/scripts/lint-article.mjs";
import * as planModule from "../skills/keyword-planner/scripts/check-plan.mjs";

const fixture = (name) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));

describe("gates are the skills/ scripts, not copies", () => {
  it("re-exports the same functions", () => {
    expect(lintArticle).toBe(lintModule.lintArticle);
    expect(checkPlan).toBe(planModule.checkPlan);
    expect(queryKey).toBe(planModule.queryKey);
  });
});

describe("lintArticle", () => {
  const ctx = { job: { primary_keyword: "przegląd pieca gazowego" } };

  it("passes a valid article", () => {
    const result = lintArticle(fixture("article-ok.json"), ctx);
    expect(result.failures).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("fails on em dash and H1", () => {
    const article = fixture("article-ok.json");
    article.title = "Przegląd pieca gazowego — poradnik";
    article.body_markdown = `# Nagłówek\n\n${article.body_markdown}`;
    const result = lintArticle(article, ctx);
    expect(result.ok).toBe(false);
    expect(result.failures).toContain("em dash in title: 1 (must be 0)");
    expect(result.failures).toContain("body contains an H1; WordPress renders the title");
  });

  it("fails when verse placeholders appear without the verse preset", () => {
    const article = fixture("article-ok.json");
    article.body_markdown += "\n\n{{verse:John.3.16}}";
    const result = lintArticle(article, ctx);
    expect(result.failures).toContain("verse placeholders used but the verse preset is off");
  });
});

describe("lintArticle: text outside the body (M5 review #11, D95)", () => {
  const ctx = {
    job: { primary_keyword: "przegląd pieca gazowego" },
    brief: {
      brand: { banned_phrases: ["w dzisiejszych czasach"], competitor_names_forbidden: ["Termex"] },
    },
    research: { sources: [{ url: "https://www.gov.pl/web/przeglady" }] },
  };

  it("checks FAQ answers, alt text, category and tags and the meta title", () => {
    const article = fixture("article-ok.json");
    expect(lintArticle(article, ctx).failures).toEqual([]);
    article.meta_title = "W dzisiejszych czasach przegląd";
    article.image = { alt_text: "Kocioł — zdjęcie" };
    article.tags = ["Termex"];
    const { failures } = lintArticle(article, ctx);
    expect(failures).toContain('banned phrase: "w dzisiejszych czasach"');
    expect(failures).toContain('forbidden competitor named: "Termex"');
    expect(failures).toContain("em dash in alt_text: 1 (must be 0)");
  });

  it("FAQ answers: only allowed links, and the article's own words", () => {
    const article = fixture("article-ok.json");
    article.faq[0].answer = article.faq[0].answer.replace(
      "raz w roku",
      "[raz w roku](https://obca.pl/)",
    );
    article.faq[1].answer = "Zupełnie inna odpowiedź niż w tekście.";
    const { failures } = lintArticle(article, ctx);
    expect(failures).toContain(
      "link in faq answer not in sources, internal targets or CTA: https://obca.pl/",
    );
    expect(failures).toContain(
      `faq answer not found word for word in the body: "${article.faq[1].question}"`,
    );
    // Formatting and link syntax don't count against the match.
    expect(failures.filter((f) => f.includes(article.faq[0].question))).toEqual([]);
  });
});

describe("checkPlan", () => {
  it("passes a valid plan", () => {
    const { plan, input } = fixture("plan-ok.json");
    const result = checkPlan(plan, input);
    expect(result.failures).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("fails on invented numbers and cannibalisation", () => {
    const { plan, input } = fixture("plan-ok.json");
    plan.new_items[0].search_volume = 600;
    input.queue = [{ id: "inny", primary_keyword: "gazowego pieca przegląd" }];
    const result = checkPlan(plan, input);
    expect(result.ok).toBe(false);
    expect(result.failures).toContain(
      '"przegląd pieca gazowego" search_volume=600 does not match data (590)',
    );
    expect(result.failures.some((f) => f.includes("cannibalises"))).toBe(true);
  });

  it("keeps phrases near the first page out of new jobs and checks supports (D173)", () => {
    const near = [
      { query: "serwis pieca", position: 14.2, impressions: 90, page: "https://hydro.pl/serwis/" },
      {
        query: "jak często przegląd pieca",
        position: 12,
        impressions: 40,
        page: "https://hydro.pl/",
      },
    ];
    // Without near_first_page, nothing changes.
    const ok = fixture("plan-ok.json");
    ok.plan.new_items[0].supports = [{ query: "serwis pieca", page: "https://hydro.pl/serwis/" }];
    ok.input.near_first_page = [near[0]];
    expect(checkPlan(ok.plan, ok.input).failures).toEqual([]);

    // A secondary that is the same query as a phrase near the first page.
    const sec = fixture("plan-ok.json");
    sec.input.near_first_page = near;
    expect(checkPlan(sec.plan, sec.input).failures).toContain(
      '"przegląd pieca gazowego" uses "jak często przegląd pieca", the same query as near-first-page phrase "jak często przegląd pieca" (its page already ranks)',
    );
    // The primary, in another word order.
    const pri = fixture("plan-ok.json");
    pri.input.near_first_page = [{ ...near[0], query: "gazowego pieca przegląd" }];
    expect(checkPlan(pri.plan, pri.input).failures.some((f) => f.includes("near-first-page"))).toBe(
      true,
    );

    // supports: copied from the input, 1 or 2 entries.
    const bad = fixture("plan-ok.json");
    bad.input.near_first_page = [near[0]];
    bad.plan.new_items[0].supports = [{ query: "serwis pieca", page: "https://hydro.pl/inna/" }];
    expect(checkPlan(bad.plan, bad.input).failures).toContain(
      '"przegląd pieca gazowego" supports "serwis pieca" (https://hydro.pl/inna/) not copied from near_first_page',
    );
    bad.plan.new_items[0].supports = [];
    expect(checkPlan(bad.plan, bad.input).failures).toContain(
      '"przegląd pieca gazowego" supports must be 1 or 2 entries from near_first_page',
    );
  });

  it("queryKey ignores word order and diacritics", () => {
    expect(queryKey("przegląd pieca gazowego")).toBe(queryKey("gazowego pieca przeglad"));
  });
});
