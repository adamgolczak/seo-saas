// D173: pages an article supports (job.supports) go first in the link
// targets and must be linked exactly once.
import { describe, expect, it } from "vitest";
import { supportLinkFailures, withSupportLinks } from "@/lib/articles/support-links.js";

const job = {
  supports: [
    { query: "serwis pieca", page: "https://hydro.pl/serwis/" },
    { query: "piec gazowy", page: "https://hydro.pl/piece" },
  ],
};

describe("supported pages", () => {
  it("puts them first in the link targets, keeping a known page's title", () => {
    const targets = [
      { url: "https://hydro.pl/a/", title: "A", topic: null },
      { url: "https://hydro.pl/serwis", title: "Serwis pieców", topic: null },
      { url: "https://hydro.pl/b/", title: "B", topic: null },
    ];
    expect(withSupportLinks(targets, job, 3)).toEqual([
      { url: "https://hydro.pl/serwis", title: "Serwis pieców", topic: null },
      { url: "https://hydro.pl/piece", title: "piec gazowy", topic: "piec gazowy" },
      { url: "https://hydro.pl/a/", title: "A", topic: null },
    ]);
    expect(withSupportLinks(targets, {}, 3)).toBe(targets);
  });
  it("fails when a page isn't linked exactly once", () => {
    const body =
      "Zobacz [serwis pieca](https://hydro.pl/serwis) i [piece](https://hydro.pl/piece/), " +
      "a potem [znów piece](https://hydro.pl/piece).";
    expect(supportLinkFailures({ body_markdown: body }, job)).toEqual([
      "supported page linked 2 times (once only): https://hydro.pl/piece",
    ]);
    expect(supportLinkFailures({ body_markdown: "Brak linków." }, job)).toEqual([
      'supported page missing (link it once, link text "serwis pieca"): https://hydro.pl/serwis/',
      'supported page missing (link it once, link text "piec gazowy"): https://hydro.pl/piece',
    ]);
    expect(supportLinkFailures({ body_markdown: "x" }, {})).toEqual([]);
  });
});
