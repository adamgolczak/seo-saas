// Onboarding crawl: text extraction and page choice (no network).
import { describe, expect, it } from "vitest";
import { capText, extractPage } from "@/lib/crawl/extract.js";
import { choosePages, classifyPage, onSite } from "@/lib/crawl/select.js";

const HTML = `<!doctype html><html lang="pl"><head><title>Hydro &amp; Serwis</title>
<script type="application/ld+json">{"@type":"Plumber"}</script></head><body>
<header><nav><a href="/oferta/">Oferta</a><a href="/kontakt/">Kontakt</a></nav><p>Tel. 600 100 200</p></header>
<div class="cookie-banner">Używamy ciasteczek</div>
<main><h1>Awarie 24/7</h1><p>Naprawiamy <b>szybko</b>.</p><ul><li>Piece</li><li>Rury</li></ul>
<script>track()</script><a href="mailto:a@b.pl">mail</a><a href="https://facebook.com/x">FB</a></main>
<footer>ul. Długa 1, Poznań</footer></body></html>`;

describe("extractPage", () => {
  it("keeps header and footer on the homepage, drops menus, scripts and cookie banners", () => {
    const p = extractPage(HTML, { baseUrl: "https://hydro.pl/", isHome: true });
    expect(p.title).toBe("Hydro & Serwis");
    expect(p.text).toBe(
      "Tel. 600 100 200\n\n## Awarie 24/7\n\nNaprawiamy szybko.\n\n- Piece\n- Rury\n\nmail FB\n\nul. Długa 1, Poznań",
    );
    expect(p.jsonLdCount).toBe(1);
    expect(p.links.map((l) => l.url)).toEqual([
      "https://hydro.pl/oferta/",
      "https://hydro.pl/kontakt/",
      "https://facebook.com/x",
    ]);
  });

  it("reads only the main content on inner pages", () => {
    const p = extractPage(HTML, { baseUrl: "https://hydro.pl/uslugi/" });
    expect(p.text).not.toContain("600 100 200");
    expect(p.text).not.toContain("Długa");
    expect(p.text).toContain("## Awarie 24/7");
  });

  it("flags noindex", () => {
    const p = extractPage(
      '<html><head><meta name="robots" content="noindex, follow"></head><body>x</body></html>',
      {
        baseUrl: "https://a.pl/",
      },
    );
    expect(p.noindex).toBe(true);
  });
});

describe("capText", () => {
  it("cuts at a paragraph or sentence near the limit", () => {
    const text = `${"a".repeat(80)}. ${"b".repeat(80)}.\n\n${"c".repeat(80)}`;
    const out = capText(text, 170);
    expect(out.endsWith("[…]")).toBe(true);
    expect(out.length).toBeLessThanOrEqual(175);
    expect(capText("krótki", 100)).toBe("krótki");
  });
});

describe("page choice", () => {
  it("classifies Polish URLs, with or without diacritics", () => {
    expect(classifyPage("https://a.pl/usługi/")).toBe("service");
    expect(classifyPage("https://a.pl/cennik")).toBe("service");
    expect(classifyPage("https://a.pl/o-nas/")).toBe("about");
    expect(classifyPage("https://a.pl/kontakt")).toBe("contact");
    expect(classifyPage("https://a.pl/blog/jak/")).toBe("post");
    expect(classifyPage("https://a.pl/x/", { postType: "post" })).toBe("post");
    expect(classifyPage("https://a.pl/x/", { title: "Kontakt z nami" })).toBe("contact");
  });

  it("stays on the site and under its path", () => {
    expect(onSite("https://www.a.pl/x", "https://a.pl/")).toBe(true);
    expect(onSite("https://b.pl/x", "https://a.pl/")).toBe(false);
    expect(onSite("https://a.pl/sklep/x", "https://a.pl/blog")).toBe(false);
    expect(onSite("https://a.pl/blog/x", "https://a.pl/blog")).toBe(true);
  });

  it("picks home, contact, about, services and newest posts, max 15, no legal or archive pages", () => {
    const c = [
      { url: "https://a.pl/kontakt/" },
      { url: "https://a.pl/kontakt" }, // duplicate
      { url: "https://a.pl/o-nas/" },
      { url: "https://a.pl/polityka-prywatnosci/" },
      { url: "https://a.pl/tag/rury/" },
      { url: "https://a.pl/?s=x" },
      { url: "https://inna.pl/kontakt/" },
      ...Array.from({ length: 8 }, (_, i) => ({ url: `https://a.pl/uslugi/u${i}/` })),
      ...Array.from({ length: 8 }, (_, i) => ({
        url: `https://a.pl/wpis-${i}/`,
        postType: "post",
        date: i,
      })),
    ];
    const out = choosePages("https://a.pl/", c);
    expect(out).toHaveLength(15);
    expect(out[0]).toEqual({ url: "https://a.pl/", type: "home" });
    expect(out.filter((p) => p.type === "contact")).toHaveLength(1);
    expect(out.map((p) => p.url)).not.toContain("https://a.pl/polityka-prywatnosci/");
    expect(out.map((p) => p.url)).not.toContain("https://a.pl/tag/rury/");
    const posts = out.filter((p) => p.type === "post").map((p) => p.url);
    expect(posts[0]).toBe("https://a.pl/wpis-7/");
  });
});
