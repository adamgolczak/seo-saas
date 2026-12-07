// Headless WordPress (D137): two addresses per site, WordPress permalinks on
// the public address, the connect screen's join choices, and what the daily
// check reads from a page.
import { describe, expect, it } from "vitest";
import { isHeadless, toPublicUrl, wpHomeUrl } from "@/lib/site-address.js";
import { joinChoices } from "@/lib/sites.js";
import { headlessProblems, readSeoHead } from "@/lib/headless.js";

const headless = { url: "https://example.pl", homeUrlKey: "wp.example.pl" };

describe("two addresses", () => {
  it("is headless only once connected to another address", () => {
    expect(isHeadless(headless)).toBe(true);
    expect(isHeadless({ url: "https://www.example.pl", homeUrlKey: "example.pl" })).toBe(false);
    expect(isHeadless({ url: "https://example.pl", homeUrlKey: null })).toBe(false);
    expect(isHeadless(null)).toBe(false);
  });

  it("puts WordPress's path on the public address", () => {
    expect(toPublicUrl(headless, "https://wp.example.pl/porady/piec/")).toBe(
      "https://example.pl/porady/piec/",
    );
    expect(toPublicUrl(headless, "http://www.wp.example.pl/?p=12#faq")).toBe(
      "https://example.pl/?p=12#faq",
    );
    expect(toPublicUrl(headless, "https://wp.example.pl")).toBe("https://example.pl/");
  });

  it("drops WordPress's subfolder and keeps the public one", () => {
    const site = { url: "https://example.pl/blog", homeUrlKey: "cms.example.pl/wp" };
    expect(toPublicUrl(site, "https://cms.example.pl/wp/porady/piec/")).toBe(
      "https://example.pl/blog/porady/piec/",
    );
    // Not under WordPress's folder: left alone.
    expect(toPublicUrl(site, "https://cms.example.pl/inne/")).toBe("https://cms.example.pl/inne/");
  });

  it("leaves other addresses and non-headless sites alone", () => {
    expect(toPublicUrl(headless, "https://inna.pl/x/")).toBe("https://inna.pl/x/");
    expect(toPublicUrl(headless, "https://wp.example.pl.evil.pl/x/")).toBe(
      "https://wp.example.pl.evil.pl/x/",
    );
    const plain = { url: "https://example.pl", homeUrlKey: "example.pl" };
    expect(toPublicUrl(plain, "https://example.pl/x/")).toBe("https://example.pl/x/");
    expect(toPublicUrl(headless, null)).toBeNull();
  });

  it("WordPress's home: the URL the plugin reports, else https on the key", () => {
    expect(wpHomeUrl({ ...headless, wpEndpoints: { home: "http://wp.example.pl/" } })).toBe(
      "http://wp.example.pl",
    );
    expect(wpHomeUrl({ ...headless, wpEndpoints: { home: "https://inna.pl/" } })).toBe(
      "https://wp.example.pl",
    );
    expect(wpHomeUrl({ url: "https://example.pl", homeUrlKey: null })).toBeNull();
  });
});

describe("joinChoices", () => {
  const site = (id, url, extra = {}) => ({
    id,
    name: url,
    url,
    homeUrlKey: null,
    connectionStatus: "pending",
    ...extra,
  });

  it("lists a subdomain match first and names the WordPress it would replace", () => {
    const out = joinChoices(
      [
        site("a", "https://inna.pl", { homeUrlKey: "inna.pl", connectionStatus: "connected" }),
        site("b", "https://www.example.pl", {
          homeUrlKey: "stary.example.pl",
          connectionStatus: "stale",
        }),
      ],
      "https://wp.example.pl",
    );
    expect(out.map((c) => [c.id, c.match, c.connectedTo])).toEqual([
      ["b", true, "stary.example.pl"],
      ["a", false, "inna.pl"],
    ]);
    expect(out[0].url).toBe("www.example.pl");
  });

  it("a disconnected site replaces nothing", () => {
    const [c] = joinChoices(
      [site("a", "https://example.pl", { homeUrlKey: "x.pl", connectionStatus: "disconnected" })],
      "https://wp.example.pl",
    );
    expect(c.connectedTo).toBeNull();
  });
});

describe("the public page's head", () => {
  const html = (head) => `<html><head>${head}</head><body></body></html>`;

  it("reads title, description, canonical, og:url and JSON-LD", () => {
    const h = readSeoHead(
      html(`<title> Piec </title><meta name="description" content="Opis">
<link rel="canonical" href="/porady/piec/"><meta property="og:url" content="https://wp.example.pl/porady/piec/">
<script type="application/ld+json">{}</script>`),
      "https://example.pl/porady/piec/",
    );
    expect(h).toEqual({
      title: "Piec",
      description: "Opis",
      canonical: "https://example.pl/porady/piec/",
      ogUrl: "https://wp.example.pl/porady/piec/",
      jsonLd: 1,
    });
  });

  it("problems in reading order; schema is only expected on an article", () => {
    const pub = { state: "ok", title: null, description: null, jsonLd: 0, wpLinks: true };
    expect(
      headlessProblems({ wp: { state: "indexable" }, public: { ...pub, isArticle: true } }),
    ).toEqual([
      "wp_indexable",
      "public_no_title",
      "public_no_description",
      "public_no_schema",
      "public_wp_address",
    ]);
    expect(
      headlessProblems({ wp: { state: "noindex" }, public: { ...pub, isArticle: false } }),
    ).not.toContain("public_no_schema");
    expect(
      headlessProblems({ wp: { state: "redirect" }, public: { state: "unreachable" } }),
    ).toEqual(["public_unreachable"]);
  });
});
