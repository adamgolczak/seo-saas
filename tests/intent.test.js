// Same search intent from shared Google results (D64).
import { describe, expect, it } from "vitest";
import {
  SAME_INTENT_SHARED,
  intentClashes,
  normalizeUrl,
  ownResult,
  sharedUrls,
} from "@/lib/planning/intent.js";
import { fold } from "@/lib/gates.js";

const top = (...urls) => urls.map((url) => ({ url }));

describe("same-intent check (D64)", () => {
  it("normalises URLs and ignores unresolved google goto links", () => {
    expect(normalizeUrl("https://www.Example.pl/a/b/")).toBe("example.pl/a/b");
    expect(normalizeUrl("http://example.pl/a?id=5")).toBe("example.pl/a?id=5");
    expect(normalizeUrl("https://google.com/goto?url=CAES123")).toBeNull();
    expect(normalizeUrl("nie url")).toBeNull();
  });

  it("counts shared results once each", () => {
    expect(
      sharedUrls(
        top("https://a.pl/1", "https://b.pl/2", "https://google.com/goto?url=X"),
        top(
          "https://www.a.pl/1/",
          "https://c.pl/3",
          "https://google.com/goto?url=X",
          "https://a.pl/1",
        ),
      ),
    ).toBe(1);
  });

  it("finds the site's own result", () => {
    expect(ownResult(top("https://x.pl/", "https://www.firma.pl/blog/a"), "https://firma.pl")).toBe(
      "https://www.firma.pl/blog/a",
    );
    expect(ownResult(top("https://x.pl/"), "https://firma.pl")).toBeNull();
  });

  it("drops jobs matching a live article or an earlier job; keeps the rest", () => {
    const base = Array.from({ length: 10 }, (_, i) => `https://s${i}.pl/`);
    const near = [...base.slice(0, SAME_INTENT_SHARED), "https://n1.pl/", "https://n2.pl/"];
    const below = [...base.slice(0, SAME_INTENT_SHARED - 1), "https://m1.pl/"];
    const out = intentClashes(
      [
        { keyword: "jak się modlić wieczorem", top: top(...near) },
        { keyword: "modlitwa za innych", top: top("https://k1.pl/", "https://k2.pl/") },
        { keyword: "modlitwa wstawiennicza", top: top("https://k1.pl/", "https://k2.pl/") },
        { keyword: "dlaczego bóg nie odpowiada", top: top(...below) },
      ],
      [{ keyword: "jak się modlić przed snem", title: "Modlitwa przed snem", top: top(...base) }],
      "https://zbor.pl",
    );
    expect([...out.keys()]).toEqual([fold("jak się modlić wieczorem")]);
    expect(out.get(fold("jak się modlić wieczorem"))).toMatchObject({
      code: "same_intent",
      title: "Modlitwa przed snem",
      shared: SAME_INTENT_SHARED,
    });
    // Two jobs sharing only 2 results (below the threshold) both stay.
    expect(out.has(fold("modlitwa wstawiennicza"))).toBe(false);
  });

  it("an own page in the top 10 means covered", () => {
    const out = intentClashes(
      [{ keyword: "zbór poznań", top: top("https://www.zbor.pl/", "https://a.pl/") }],
      [],
      "https://zbor.pl",
    );
    expect(out.get(fold("zbór poznań"))).toEqual({ code: "covered", url: "https://www.zbor.pl/" });
  });
});
