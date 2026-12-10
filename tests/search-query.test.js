import { describe, expect, it } from "vitest";
import {
  GROUP_LIMIT,
  escapeLike,
  foldText,
  matchPages,
  matchSections,
  matchRange,
  matches,
  normalizeQuery,
  queryWords,
} from "@/lib/search-query.js";

describe("search query (⌘K, step 6d)", () => {
  it("folds case and Polish diacritics without changing the length", () => {
    expect(foldText("ŹRÓDŁA Żółw Ąę Ćń Ś")).toBe("zrodla zolw ae cn s");
    const s = "Łódź – 2026 🚀";
    expect(foldText(s)).toHaveLength(s.length);
  });

  it("normalises the query and splits it into words", () => {
    expect(normalizeQuery("  piec \n gazowy  ")).toBe("piec gazowy");
    expect(normalizeQuery("x".repeat(300))).toHaveLength(100);
    expect(normalizeQuery(null)).toBe("");
    expect(queryWords("Przegląd  PIECA")).toEqual(["przeglad", "pieca"]);
    expect(queryWords("a b c d e f g")).toHaveLength(5);
  });

  it("escapes LIKE wildcards", () => {
    expect(escapeLike("50%_off\\")).toBe("50\\%\\_off\\\\");
  });

  it("matches every word in any order", () => {
    expect(matches("Przegląd pieca gazowego", "gazowego przeglad")).toBe(true);
    expect(matches("Przegląd pieca gazowego", "piec kocioł")).toBe(false);
    expect(matches("Przegląd pieca", "")).toBe(false);
  });

  it("finds where the first word sits, on the original text", () => {
    const text = "Jak często robić przegląd?";
    const r = matchRange(text, "PRZEGLAD pieca");
    expect(text.slice(...r)).toBe("przegląd");
    expect(matchRange(text, "kocioł")).toBeNull();
    expect(matchRange(text, "")).toBeNull();
  });

  it("lists every page for an empty query, else the matching ones", () => {
    const pages = [
      { key: "keywords", label: "Słowa kluczowe" },
      { key: "calendar", label: "Kalendarz" },
      { key: "activity", label: "Dziennik pracy" },
    ];
    expect(matchPages(pages, "")).toEqual(pages);
    expect(matchPages(pages, "slowa").map((p) => p.key)).toEqual(["keywords"]);
    const many = Array.from({ length: 12 }, (_, i) => ({ key: i, label: `Strona ${i}` }));
    expect(matchPages(many, "strona")).toHaveLength(GROUP_LIMIT);
    // A sub-page matches on its parent's name too.
    const sub = [{ key: "a", label: "Źródła ruchu", match: "Źródła ruchu Analityka" }];
    expect(matchPages(sub, "analityka")).toEqual(sub);
    // Word starts only: "anal" isn't found inside "Kanały" (F38).
    const channels = [{ key: "c", label: "Kanały" }];
    expect(matchPages(channels, "anal")).toEqual([]);
    expect(matchPages(channels, "kana")).toEqual(channels);
  });

  it("sections only for a query, by their heading", () => {
    const sections = [
      { key: "cities", label: "Miasta" },
      { key: "links", label: "Kliknięte linki" },
    ];
    expect(matchSections(sections, "")).toEqual([]);
    expect(matchSections(sections, "klikniete").map((s) => s.key)).toEqual(["links"]);
  });
});
