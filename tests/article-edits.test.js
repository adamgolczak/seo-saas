import { describe, expect, it } from "vitest";
import { applyEdits, isArticleJson, isEditReply } from "@/lib/articles/edits.js";

const draft = {
  title: "Przegląd pieca",
  meta_description: "Kiedy zrobić przegląd.",
  body_markdown: "Pierwsze zdanie. Drugie zdanie.\n\nTrzecie zdanie. Drugie zdanie powtórzone.",
  faq: [{ question: "Jak?", answer: "Pierwsze zdanie. Inne." }],
};

describe("repair edits (D134)", () => {
  it("replaces in every field where the passage occurs once, FAQ included", () => {
    const { article, applied, skipped } = applyEdits(draft, [
      { find: "Pierwsze zdanie.", replace: "Nowe zdanie." },
    ]);
    expect(applied).toBe(1);
    expect(skipped).toEqual([]);
    expect(article.body_markdown.startsWith("Nowe zdanie. Drugie")).toBe(true);
    expect(article.faq[0].answer).toBe("Nowe zdanie. Inne.");
    expect(draft.body_markdown.startsWith("Pierwsze")).toBe(true); // input untouched
  });

  it("deletes with one neighbouring space, follows \\n escapes, skips what it can't place", () => {
    const { article, applied, skipped } = applyEdits(draft, [
      { find: "Trzecie zdanie.", replace: "" },
      { find: "Drugie zdanie", replace: "y" },
      { find: "Drugie zdanie.\\n\\nDrugie", replace: "x" },
      { find: "", replace: "z" },
      { find: "Nie ma.", replace: "" },
    ]);
    expect(article.body_markdown).toBe("Pierwsze zdanie. x zdanie powtórzone.");
    expect(applied).toBe(2);
    expect(skipped).toEqual([
      { edit: 2, reason: "not_unique" },
      { edit: 4, reason: "malformed" },
      { edit: 5, reason: "not_found" },
    ]);
  });

  it("tells an edit reply from a whole article", () => {
    expect(isEditReply({ edits: [] })).toBe(true);
    expect(isEditReply({ edits: [], body_markdown: "x" })).toBe(false);
    expect(isArticleJson(JSON.stringify(draft))).toBe(true);
    expect(isArticleJson("{not json")).toBe(false);
    expect(isArticleJson('{"title":"x"}')).toBe(false);
  });
});
