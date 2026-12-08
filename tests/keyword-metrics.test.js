import { describe, expect, it } from "vitest";
import { HEAD_VOLUME, isHeadPhrase, knownKd } from "@/lib/keyword-metrics.js";
import { scatterModel } from "@/lib/keyword-chart.js";

describe("keyword metrics (J.4, F13)", () => {
  it("treats difficulty 0, null and junk as unknown (kdBand shows a dash)", () => {
    expect(knownKd(0)).toBeNull();
    expect(knownKd(null)).toBeNull();
    expect(knownKd("abc")).toBeNull();
    expect(knownKd(1)).toBe(1);
    expect(knownKd("45")).toBe(45);
  });
  it("flags phrases from HEAD_VOLUME searches as very general", () => {
    expect(isHeadPhrase(HEAD_VOLUME)).toBe(true);
    expect(isHeadPhrase(49500)).toBe(true);
    expect(isHeadPhrase(HEAD_VOLUME - 1)).toBe(false);
    expect(isHeadPhrase(null)).toBe(false);
  });
  it("keeps difficulty-0 phrases off the scatter", () => {
    const m = scatterModel([
      { id: 1, keyword: "a", searchVolume: 49500, keywordDifficulty: 0 },
      { id: 2, keyword: "b", searchVolume: 300, keywordDifficulty: 12 },
    ]);
    expect(m.points.map((p) => p.id)).toEqual([2]);
    expect(m.missing).toBe(1);
  });
});
