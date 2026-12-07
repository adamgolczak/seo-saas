import { describe, expect, it } from "vitest";
import {
  CATHOLIC_ONLY_NOTE,
  isCatholicHost,
  mergeTops,
  traditionQuery,
  withTraditionNote,
} from "@/lib/articles/church-sources.js";

const r = (url, position) => ({ url, position });

describe("church sources (D132)", () => {
  it("knows Catholic hosts, with or without www and subdomains", () => {
    expect(isCatholicHost("https://deon.pl/wiara/x")).toBe(true);
    expect(isCatholicHost("https://www.omnesmag.com/pl/x")).toBe(true);
    expect(isCatholicHost("https://info.wiara.pl/x")).toBe(true);
    expect(isCatholicHost("https://zbor.pl/x")).toBe(false);
    expect(isCatholicHost("https://notdeon.pl/x")).toBe(false);
    expect(isCatholicHost("not a url")).toBe(false);
  });

  it("adds the qualifier to the keyword", () => {
    expect(traditionQuery(" jak się modlić ")).toBe("jak się modlić ewangeliczny");
  });

  it("alternates both lists by position, each URL once, renumbered", () => {
    const merged = mergeTops(
      [r("https://a.pl/1", 1), r("https://a.pl/2", 2), r("https://adonai.pl/m/?id=1", 3)],
      [r("https://b.pl/1", 1), r("https://a.pl/1/", 2), r("https://adonai.pl/m/?id=2", 3)],
    );
    expect(merged.map((x) => [x.url, x.position])).toEqual([
      ["https://a.pl/1", 1],
      ["https://b.pl/1", 2],
      ["https://a.pl/2", 3],
      ["https://adonai.pl/m/?id=1", 4],
      ["https://adonai.pl/m/?id=2", 5],
    ]);
    expect(mergeTops(undefined, [r("https://b.pl/1", 1)])).toHaveLength(1);
  });

  it("notes only when every web source is Catholic", () => {
    const cat = [{ url: "https://deon.pl/a" }, { url: "https://gosc.pl/b" }];
    expect(withTraditionNote("Notes.", cat)).toBe(`Notes.\n\n${CATHOLIC_ONLY_NOTE}`);
    expect(withTraditionNote("", cat)).toBe(CATHOLIC_ONLY_NOTE);
    expect(withTraditionNote("Notes.", [...cat, { url: "https://zbor.pl/c" }])).toBe("Notes.");
    expect(withTraditionNote("Notes.", [])).toBe("Notes.");
    expect(withTraditionNote("Notes.", [{ url: null, title: "tekst klienta" }])).toBe("Notes.");
  });
});
