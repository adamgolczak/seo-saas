// WordPress post HTML back to the article's Markdown (D23, D29) and the
// panel's cleaned preview of WordPress HTML.
import { describe, expect, it } from "vitest";
import { renderPublishHtml } from "@/lib/articles/publish-html.js";
import {
  canonicalHtml,
  entityFindings,
  importBody,
  previewHtml,
  wpToMarkdown,
} from "@/lib/articles/wp-html.js";
import { lintMessage } from "@/lib/articles/lint-messages.js";
import { goodArticle } from "./helpers/writer.js";

const SITE = "https://firma.pl";
const roundTrips = (html) => {
  const body = importBody(html, { siteUrl: SITE });
  expect(body.bodyFormat).toBe("markdown");
  expect(canonicalHtml(renderPublishHtml(body.bodyMarkdown, { siteUrl: SITE }))).toBe(
    canonicalHtml(html),
  );
  return body.bodyMarkdown;
};

describe("importing a WordPress edit", () => {
  it("our own pushed HTML comes back as Markdown that renders the same", () => {
    const md = goodArticle().body_markdown;
    const html = renderPublishHtml(md, { siteUrl: SITE });
    roundTrips(html);
    // The Markdown WordPress still holds is kept as written.
    expect(importBody(html, { siteUrl: SITE, known: [md] }).bodyMarkdown).toBe(md);
  });

  it("a small change in WordPress keeps the rest of the Markdown", () => {
    const md = goodArticle().body_markdown;
    const html = renderPublishHtml(md, { siteUrl: SITE }).replace(
      "Zwykle około godziny.",
      "Zwykle około półtorej godziny.",
    );
    const out = roundTrips(html);
    expect(out).toContain("Zwykle około półtorej godziny.");
    expect(out).toMatch(/^## /m);
  });

  it("core blocks of the block editor (comments and their classes dropped)", () => {
    const html = [
      '<!-- wp:heading --><h2 class="wp-block-heading">Ile to kosztuje?</h2><!-- /wp:heading -->',
      '<!-- wp:paragraph --><p>Cena <strong>od 200 zł</strong>, zobacz <a href="https://www.gov.pl/web/przeglady" data-type="link" data-id="1">przepisy</a>.</p><!-- /wp:paragraph -->',
      '<!-- wp:list --><ul class="wp-block-list"><!-- wp:list-item --><li>raz w roku</li><!-- /wp:list-item --><!-- wp:list-item --><li>po awarii</li><!-- /wp:list-item --></ul><!-- /wp:list -->',
      '<!-- wp:quote --><blockquote class="wp-block-quote"><!-- wp:paragraph --><p>Cytat</p><!-- /wp:paragraph --></blockquote><!-- /wp:quote -->',
      '<!-- wp:table --><figure class="wp-block-table"><table class="has-fixed-layout"><thead><tr><th>Usługa</th><th>Cena</th></tr></thead><tbody><tr><td>Przegląd</td><td>200 zł</td></tr></tbody></table></figure><!-- /wp:table -->',
      '<!-- wp:separator --><hr class="wp-block-separator has-alpha-channel-opacity"/><!-- /wp:separator -->',
    ].join("\n\n");
    expect(roundTrips(html)).toBe(
      [
        "## Ile to kosztuje?",
        "Cena **od 200 zł**, zobacz [przepisy](https://www.gov.pl/web/przeglady).",
        "- raz w roku\n- po awarii",
        "> Cytat",
        "| Usługa | Cena |\n| --- | --- |\n| Przegląd | 200 zł |",
        "---",
      ].join("\n\n"),
    );
  });

  it("the classic editor's text without <p> tags", () => {
    const out = roundTrips("Pierwszy akapit.\n\nDrugi akapit\nz nową linią.\n\n<h2>Nagłówek</h2>");
    expect(out).toBe("Pierwszy akapit.\n\nDrugi akapit\\\nz nową linią.\n\n## Nagłówek");
  });

  it("text that looks like Markdown stays text", () => {
    const out = roundTrips(
      "<p>2024. rok: cena 5 * 3 = 15 zł, _nie_ #1 [1] &lt;b&gt; i AT&amp;T &amp;copy;</p><p>- myślnik na początku</p>",
    );
    expect(wpToMarkdown("<p>2024. rok</p>")).toBe("2024\\. rok");
    expect(out).toContain("\\- myślnik");
  });

  it("nested and numbered lists", () => {
    roundTrips('<ol start="3"><li>trzy<ul><li>a</li><li>b</li></ul></li><li>cztery</li></ol>');
    roundTrips("<ul><li><p>luźna lista</p></li></ul>");
  });

  it.each([
    [
      "an image",
      '<p>Tekst</p><figure class="wp-block-image"><img src="https://firma.pl/a.jpg" alt=""/></figure>',
    ],
    [
      "a gallery block",
      '<!-- wp:gallery {"ids":[1,2]} --><figure class="wp-block-gallery"></figure><!-- /wp:gallery -->',
    ],
    ["a shortcode", '<p>[contact-form-7 id="5"]</p>'],
    ["the more tag", "<p>Wstęp</p><!--more--><p>Dalej</p>"],
    ["a styled paragraph", '<p style="color:red">Uwaga</p>'],
    ["an aligned paragraph", '<p class="has-text-align-center">Środek</p>'],
    ["a heading anchor", '<h2 id="cena" class="wp-block-heading">Cena</h2>'],
    [
      "an embed",
      '<!-- wp:embed {"url":"https://youtu.be/x"} --><figure></figure><!-- /wp:embed -->',
    ],
    ["a div wrapper", "<div><p>Tekst</p></div>"],
    ["a table without a header row", "<table><tbody><tr><td>a</td></tr></tbody></table>"],
  ])("keeps the HTML untouched with %s (D29)", (_, html) => {
    expect(importBody(html, { siteUrl: SITE })).toEqual({
      bodyFormat: "html",
      bodyMarkdown: null,
      bodyHtml: html,
    });
  });

  it("a link with an unsafe address isn't turned into Markdown", () => {
    expect(importBody('<p><a href="javascript:alert(1)">x</a></p>').bodyFormat).toBe("html");
  });
});

describe("previewing WordPress HTML in the panel", () => {
  it("keeps the text and safe structure, drops scripts, frames, styles and handlers", () => {
    const out = previewHtml(
      [
        '<h2 class="x" onclick="alert(1)">Tytuł</h2>',
        "<script>alert(1)</script><style>p{}</style>",
        '<p style="color:red">Tekst <a href="javascript:alert(1)">zły</a> i <a href="https://gov.pl" onmouseover="x()">dobry</a></p>',
        '<iframe src="https://evil.example"></iframe>',
        '<img src="x" onerror="alert(1)" alt="Kocioł">',
        '<div><span data-x="1">w środku</span></div><!-- komentarz -->',
      ].join(""),
    );
    expect(out).toBe(
      '<h2>Tytuł</h2><p>Tekst zły i <a href="https://gov.pl" target="_blank" rel="noopener nofollow">dobry</a></p><p>[Kocioł]</p><p>w środku</p>',
    );
  });

  it("escapes text", () => {
    expect(previewHtml("<p>a &lt;b&gt; &amp; c</p>")).toBe("<p>a &lt;b&gt; &amp; c</p>");
  });

  it("keeps inline tags inside their sentence in classic-editor posts without <p>", () => {
    const out = previewHtml(
      "Słowo pochodzi od greckiego <em>biblia</em>, oznaczającego.\n\n<h2>Tytuł</h2>\n\n<strong>Religijne</strong> – podstawa wiary.\nDruga linia.",
    );
    expect(out).toBe(
      "<p>Słowo pochodzi od greckiego <em>biblia</em>, oznaczającego.</p><h2>Tytuł</h2><p><strong>Religijne</strong> – podstawa wiary.<br>Druga linia.</p>",
    );
  });

  it("keeps blocks apart when the classic editor separates them by one newline", () => {
    const out = previewHtml(
      "Wstęp.\r\n<h2>Nazwa</h2>\r\nOd greckiego <em>biblia</em>, czyli księgi.\r\n<ul>\r\n \t<li><strong>Tora</strong> – pięć ksiąg</li>\r\n</ul>\r\nKoniec.",
    );
    expect(out).toBe(
      "<p>Wstęp.</p><h2>Nazwa</h2><p>Od greckiego <em>biblia</em>, czyli księgi.</p><ul>\r\n \t<li><strong>Tora</strong> – pięć ksiąg</li>\r\n</ul><p>Koniec.</p>",
    );
  });
});

describe("entityFindings (F1)", () => {
  it("finds an entity a reader sees as code in post HTML, once each", () => {
    const v = {
      bodyFormat: "html",
      bodyHtml:
        "<p>głębszego &amp;ndash; to &amp;ndash; i &amp;#8211;</p><p>A &ndash; B &amp; C</p>",
    };
    expect(entityFindings(v)).toEqual([
      "literal HTML entity in body: &ndash;",
      "literal HTML entity in body: &#8211;",
    ]);
    expect(lintMessage(entityFindings(v)[0])).toEqual({
      key: "entity",
      values: { entity: "&ndash;" },
    });
  });

  it("finds an escaped entity in Markdown, not a plain one", () => {
    expect(entityFindings({ bodyFormat: "markdown", bodyMarkdown: "A &ndash; B" })).toEqual([]);
    expect(entityFindings({ bodyFormat: "markdown", bodyMarkdown: "A &amp;nbsp; B & C" })).toEqual([
      "literal HTML entity in body: &nbsp;",
    ]);
  });
});
