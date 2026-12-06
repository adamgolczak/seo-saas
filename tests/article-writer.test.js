// Writer, pure parts: mechanical fixes (D70 step 1), the fact check reply,
// batch or direct call (D33), batch pricing units, the retry conversation.
import { describe, expect, it } from "vitest";
import { lintArticle } from "@/lib/gates.js";
import { fixMechanical } from "@/lib/articles/fixes.js";
import { readFactCheck, writeMode } from "@/lib/articles/writer.js";
import { skillMessages, usageUnits } from "@/lib/ai/claude.js";
import { ruleOf } from "@/lib/articles/stats.js";
import { GOV, goodArticle, lintCtx } from "./helpers/writer.js";

describe("goodArticle helper", () => {
  it("passes the real lint gate", () => {
    const res = lintArticle(goodArticle(), lintCtx());
    expect(res.failures).toEqual([]);
    expect(res.ok).toBe(true);
  });
});

describe("fixMechanical", () => {
  it("replaces em dashes everywhere, FAQ included, and the gate then passes", () => {
    const a = goodArticle();
    a.title = "Przegląd pieca — kiedy i jak go zrobić?";
    a.body_markdown = a.body_markdown
      .replace("to obowiązek", "— to obowiązek")
      .replace("przed sezonem grzewczym.", "przed sezonem grzewczym—naprawdę");
    // The FAQ answer is the capsule word for word, dash included (D95).
    a.faq[0].answer = a.faq[0].answer.replace(
      "przed sezonem grzewczym.",
      "przed sezonem grzewczym—naprawdę",
    );
    expect(lintArticle(a, lintCtx()).ok).toBe(false);
    const { article, fixes } = fixMechanical(a, lintCtx());
    expect(article.title).toBe("Przegląd pieca – kiedy i jak go zrobić?");
    expect(article.faq[0].answer).toMatch(/ – naprawdę$/);
    expect(fixes).toEqual([{ fix: "em_dash", count: 4 }]);
    expect(lintArticle(article, lintCtx()).ok).toBe(true);
    // The input is left as it was.
    expect(a.title).toContain("—");
  });

  it("also fixes alt text, category and tags, and unlinks bad links in FAQ answers (M5 review #11)", () => {
    const a = goodArticle();
    a.image = { ...(a.image ?? {}), alt_text: "Kocioł — zdjęcie" };
    a.category = "Porady — piece";
    a.tags = ["serwis — piec"];
    a.faq[0].answer = `${a.faq[0].answer} [Tu](https://obca.pl/x)`;
    const { article, fixes } = fixMechanical(a, lintCtx());
    expect(article.image.alt_text).toBe("Kocioł – zdjęcie");
    expect(article.category).toBe("Porady – piece");
    expect(article.tags).toEqual(["serwis – piec"]);
    expect(article.faq[0].answer).toMatch(/ Tu$/);
    expect(fixes).toContainEqual({ fix: "em_dash", count: 3 });
    expect(fixes).toContainEqual(
      expect.objectContaining({ fix: "unlinked", url: "https://obca.pl/x", in: "faq" }),
    );
  });

  it("drops an H1 that repeats the title and turns another into an H2", () => {
    const a = goodArticle();
    a.body_markdown = `# ${a.title}\n\n${a.body_markdown}\n\n# Coś jeszcze`;
    const { article, fixes } = fixMechanical(a, lintCtx());
    expect(article.body_markdown.startsWith("**W skrócie:**")).toBe(true);
    expect(article.body_markdown).toContain("## Coś jeszcze");
    expect(fixes.map((f) => f.fix)).toEqual(["h1_removed", "h1_to_h2"]);
  });

  it("unlinks URLs the writer wasn't given and generic anchors, keeping the words", () => {
    const a = goodArticle();
    a.body_markdown += "\n\nWięcej w [raporcie GUS](https://stat.gov.pl/x) i [tutaj](" + GOV + ").";
    a.sources_cited = [GOV, "https://stat.gov.pl/x"];
    const { article, fixes } = fixMechanical(a, lintCtx());
    expect(article.body_markdown).toContain("Więcej w raporcie GUS i tutaj.");
    expect(article.body_markdown).toContain(`[raz w roku](${GOV})`);
    expect(article.sources_cited).toEqual([GOV]);
    expect(fixes.map((f) => [f.reason, f.anchor])).toEqual([
      ["not_allowed", "raporcie GUS"],
      ["generic_anchor", "tutaj"],
    ]);
  });

  it("leaves a duplicate rejection alone", () => {
    const reply = { status: "rejected_duplicate", job_id: "x", duplicate_of: "https://a.pl/b" };
    expect(fixMechanical(reply, lintCtx())).toEqual({ article: reply, fixes: [] });
  });
});

describe("readFactCheck", () => {
  it("turns red flags into blocking lines with the claim; style notes don't block", () => {
    const res = readFactCheck({
      claims: [
        {
          id: "c1",
          section: "Ile kosztuje?",
          claim: "Przegląd kosztuje 17 zł.",
          verdict: "unsupported",
        },
        { id: "c2", claim: "Woda zamarza w 0°C.", verdict: "common" },
      ],
      red_flags: [{ claim_id: "c1", code: "no_source", note: "Brak w źródłach." }],
      style_notes: [{ section: "Wstęp", note: "Ogólnikowe zdanie." }],
    });
    expect(res.ok).toBe(false);
    expect(res.failures).toEqual([
      'fact check no_source [Ile kosztuje?]: "Przegląd kosztuje 17 zł." (Brak w źródłach.)',
    ]);
    expect(res.notes).toEqual(["Wstęp: Ogólnikowe zdanie."]);
    expect(readFactCheck({ claims: [], red_flags: [] }).ok).toBe(true);
  });

  it("refuses a reply without claims or red flags (the job retries)", () => {
    expect(() => readFactCheck({ verdict: "ok" })).toThrow(/claims or red_flags/);
  });
});

describe("writeMode", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const now = new Date("2026-12-07T09:00:00Z");
  const at = (days) => ({ publishAt: new Date(now.getTime() + days * DAY) });
  it("uses the Batch API only while the full approval window still fits after it", () => {
    const site = { approvalMode: "auto_after_days", autoAfterDays: 3 };
    expect(writeMode(at(4), site, now)).toBe("batch"); // on schedule (D33)
    expect(writeMode(at(3.4), site, now)).toBe("sync");
    // Manual sites use the 3-day window.
    expect(writeMode(at(3.6), { approvalMode: "always_manual", autoAfterDays: 7 }, now)).toBe(
      "batch",
    );
  });
});

describe("batch pricing and the retry conversation", () => {
  it("prices batch results from the :batch rows", () => {
    const units = usageUnits(
      "claude-sonnet-5-5",
      { input_tokens: 10, output_tokens: 5 },
      { batch: true },
    );
    expect(units.map((u) => u.item)).toEqual([
      "claude-sonnet-5-5:batch",
      "claude-sonnet-5-5:batch",
    ]);
    expect(usageUnits("claude-sonnet-5-5", { input_tokens: 1 })[0].item).toBe("claude-sonnet-5-5");
  });

  it("appends the failures and the given instruction after the earlier reply", () => {
    const msgs = skillMessages(
      { a: 1 },
      { previousText: "{}", failures: ["x"], instruction: "Fix x only." },
    );
    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(msgs[2].content).toBe(
      "The app's quality gate rejected your previous answer:\n- x\n\nFix x only.",
    );
  });
});

describe("ruleOf", () => {
  it("maps every gate failure to a rule key", () => {
    const cases = {
      "em dash in body: 2 (must be 0)": "em_dash",
      'banned phrase: "tani"': "banned_phrase",
      'anchor over 3 words: "a b c d"': "anchor_length",
      "link not in sources, internal targets or CTA: https://x.pl": "link_not_allowed",
      "internal links: 1 (need 3 to 5)": "internal_links",
      "body contains an H1; WordPress renders the title": "h1",
      "TL;DR block missing or malformed (label missing, 0 bullets, need 3 to 5)": "tldr",
      'faq question not found as an H2: "x"': "faq_not_h2",
      "H2 capsule ratio 20% (target 60 to 70%)": "capsule_ratio",
      "word count 900 is more than 15% off target 1400": "word_count",
      "Three Kings: keyword in 1 H2 (need at least 2)": "three_kings",
      "meta_description length 10 (120 to 160)": "meta_description",
      "plain-text Bible reference found; use {{verse:…}} or {{ref:…}} placeholders": "verses",
      'fact check no_source [Wstęp]: "x"': "fact_no_source",
      "something new": "other",
    };
    for (const [failure, rule] of Object.entries(cases)) expect(ruleOf(failure)).toBe(rule);
  });
});
