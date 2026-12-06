// The HTML pushed to WordPress (publish step): same safety as the preview,
// external links open in a new tab, the site's own links don't.
import { describe, expect, it } from "vitest";
import { renderPublishHtml } from "@/lib/articles/publish-html.js";
import { hasVerses } from "@/lib/articles/publish.js";

const SITE = "https://www.hydro.pl";

describe("renderPublishHtml", () => {
  it("renders headings, lists, tables and bold text", () => {
    const html = renderPublishHtml(
      "## Ile to kosztuje?\n\nOd **150 zł**.\n\n- raz\n- dwa\n\n| a | b |\n|---|---|\n| 1 | 2 |",
      { siteUrl: SITE },
    );
    expect(html).toContain("<h2>Ile to kosztuje?</h2>");
    expect(html).toContain("<strong>150 zł</strong>");
    expect(html).toContain("<li>raz</li>");
    expect(html).toContain("<table>");
  });

  it("escapes raw HTML and drops unsafe links and images", () => {
    const html = renderPublishHtml(
      '<script>alert(1)</script>\n\n[klik](javascript:alert(1)) ![x](https://e.pl/a.png) <b onclick="x">b</b>',
      { siteUrl: SITE },
    );
    expect(html).not.toMatch(/<script|<b |href="javascript|<img/);
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("klik");
  });

  it("opens other sites in a new tab, keeps the site's own links plain", () => {
    const html = renderPublishHtml(
      "[GUS](https://stat.gov.pl/a) i [oferta](https://hydro.pl/oferta/) i [kontakt](/kontakt/)",
      { siteUrl: SITE },
    );
    expect(html).toContain(
      '<a href="https://stat.gov.pl/a" target="_blank" rel="noopener">GUS</a>',
    );
    expect(html).toContain('<a href="https://hydro.pl/oferta/">oferta</a>');
    expect(html).toContain('<a href="/kontakt/">kontakt</a>');
    expect(html).not.toContain("nofollow");
  });
});

describe("hasVerses", () => {
  it("finds verse placeholders in the body or the FAQ", () => {
    expect(hasVerses({ bodyMarkdown: "Tekst." })).toBe(false);
    expect(hasVerses({ bodyMarkdown: "{{verse:John.3.16}}" })).toBe(true);
    expect(
      hasVerses({ bodyMarkdown: "x", faq: [{ question: "q", answer: "{{ref:Rom.8.28}}" }] }),
    ).toBe(true);
  });
});
