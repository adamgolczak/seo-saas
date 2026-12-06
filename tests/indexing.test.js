// Indexing check (D10, M5 step 7d): the pure parts. Robots rules follow
// Google's robots meta tag docs (meta robots/googlebot, X-Robots-Tag with an
// optional user agent, "none" = noindex); a missing canonical is fine.
import { describe, expect, it } from "vitest";
import {
  afterCheck,
  canonicalOk,
  headerNoindex,
  indexingState,
  postSitemapOrder,
  problemsOf,
  readPageHead,
  REPORT_AFTER_FAILS,
  sitemapLocs,
  sitemapsFromRobots,
} from "@/lib/articles/indexing.js";
import { page, POST, sitemapIndex, urlset } from "./helpers/fake-site.js";

describe("noindex", () => {
  it("reads X-Robots-Tag for every crawler or for Google only", () => {
    expect(headerNoindex({ "x-robots-tag": "noindex" })).toBe(true);
    expect(headerNoindex({ "x-robots-tag": "NONE" })).toBe(true);
    expect(headerNoindex({ "x-robots-tag": "noindex, nofollow" })).toBe(true);
    expect(headerNoindex({ "x-robots-tag": "googlebot: noindex" })).toBe(true);
    expect(headerNoindex({ "x-robots-tag": ["nofollow", "noindex"] })).toBe(true);
    // Rules for another crawler, or rules that don't block indexing.
    expect(headerNoindex({ "x-robots-tag": "otherbot: noindex, nofollow" })).toBe(false);
    expect(headerNoindex({ "x-robots-tag": "googlebot: nofollow, otherbot: noindex" })).toBe(false);
    expect(headerNoindex({ "x-robots-tag": "noarchive, nosnippet" })).toBe(false);
    expect(headerNoindex({ "x-robots-tag": "unavailable_after: 25 Jun 2030 15:00:00 PST" })).toBe(
      false,
    );
    expect(headerNoindex({})).toBe(false);
  });

  it("reads meta robots and googlebot, not other crawlers", () => {
    expect(readPageHead(page({ robots: "noindex, follow" }).body, POST).metaNoindex).toBe(true);
    expect(readPageHead(page({ robots: "max-image-preview:large" }).body, POST).metaNoindex).toBe(
      false,
    );
    const html = (name, content) =>
      `<html><head><meta name="${name}" content="${content}"></head></html>`;
    expect(readPageHead(html("googlebot", "none"), POST).metaNoindex).toBe(true);
    expect(readPageHead(html("ROBOTS", "NOINDEX"), POST).metaNoindex).toBe(true);
    expect(readPageHead(html("bingbot", "noindex"), POST).metaNoindex).toBe(false);
  });
});

describe("canonical", () => {
  it("resolves the link and compares it with the page", () => {
    expect(readPageHead(page().body, POST).canonical).toBe(POST);
    const rel = '<html><head><link rel="canonical" href="/przeglad-pieca"></head></html>';
    expect(readPageHead(rel, POST).canonical).toBe("https://firma.pl/przeglad-pieca");
    expect(readPageHead(page({ canonical: null }).body, POST).canonical).toBeNull();

    expect(canonicalOk(null, POST)).toBe(true);
    expect(canonicalOk("https://www.firma.pl/przeglad-pieca", POST)).toBe(true);
    expect(canonicalOk("https://firma.pl/Przegl%C4%85d/", "https://firma.pl/przegląd")).toBe(true);
    expect(canonicalOk("https://firma.pl/", POST)).toBe(false);
    expect(canonicalOk("https://inna.pl/przeglad-pieca/", POST)).toBe(false);
  });
});

describe("sitemaps", () => {
  it("parses url sets and indexes, and refuses HTML", () => {
    expect(sitemapLocs(urlset("https://firma.pl/a/?x=1&amp;y=2").body)).toEqual({
      isIndex: false,
      locs: ["https://firma.pl/a/?x=1&y=2"],
    });
    expect(sitemapLocs(sitemapIndex("https://firma.pl/post-sitemap.xml").body).isIndex).toBe(true);
    expect(
      sitemapLocs("<urlset><url><loc><![CDATA[https://firma.pl/b/]]></loc></url></urlset>"),
    ).toEqual({ isIndex: false, locs: ["https://firma.pl/b/"] });
    expect(sitemapLocs("<!doctype html><html><body>404</body></html>")).toBeNull();
  });

  it("takes robots.txt sitemaps on the site only", () => {
    const robots =
      "User-agent: *\nSitemap: https://firma.pl/sitemap_index.xml\nsitemap: https://cdn.obcy.pl/s.xml\n";
    expect(sitemapsFromRobots(robots, "https://firma.pl/")).toEqual([
      "https://firma.pl/sitemap_index.xml",
    ]);
  });

  it("reads post sitemaps newest first", () => {
    expect(
      postSitemapOrder([
        "https://firma.pl/wp-sitemap-posts-post-1.xml",
        "https://firma.pl/wp-sitemap-posts-post-2.xml",
        "https://firma.pl/wp-sitemap-posts-page-1.xml",
        "https://firma.pl/wp-sitemap-taxonomies-post_tag-1.xml",
        "https://firma.pl/wp-sitemap-users-1.xml",
      ]),
    ).toEqual([
      "https://firma.pl/wp-sitemap-posts-post-2.xml",
      "https://firma.pl/wp-sitemap-posts-post-1.xml",
    ]);
    expect(
      postSitemapOrder([
        "https://firma.pl/post-sitemap.xml",
        "https://firma.pl/post-sitemap2.xml",
        "https://firma.pl/page-sitemap.xml",
        "https://firma.pl/category-sitemap.xml",
      ]),
    ).toEqual(["https://firma.pl/post-sitemap2.xml", "https://firma.pl/post-sitemap.xml"]);
    // Nothing looks like posts: every sub-sitemap, last first.
    expect(postSitemapOrder(["https://firma.pl/s1.xml", "https://firma.pl/s2.xml"])).toEqual([
      "https://firma.pl/s2.xml",
      "https://firma.pl/s1.xml",
    ]);
  });
});

describe("result", () => {
  it("lists the problems in order", () => {
    expect(
      problemsOf({ httpStatus: 200, hasNoindex: false, canonicalOk: true, inSitemap: true }),
    ).toEqual([]);
    expect(
      problemsOf({
        httpStatus: 404,
        hasNoindex: null,
        canonicalOk: null,
        inSitemap: false,
        sitemapUrl: "https://firma.pl/wp-sitemap.xml",
      }),
    ).toEqual([
      { code: "http", status: 404 },
      { code: "not_in_sitemap", url: "https://firma.pl/wp-sitemap.xml" },
    ]);
    expect(
      problemsOf({
        httpStatus: 200,
        hasNoindex: true,
        canonicalOk: false,
        canonicalUrl: "https://firma.pl/",
        inSitemap: false,
        sitemapUrl: null,
      }).map((p) => p.code),
    ).toEqual(["noindex", "canonical", "no_sitemap"]);
    expect(problemsOf({ error: "ETIMEDOUT", inSitemap: null })).toEqual([{ code: "unreachable" }]);
    expect(problemsOf({ offsite: true, redirectedTo: "https://inna.pl/" })).toEqual([
      { code: "redirect", url: "https://inna.pl/" },
    ]);
    // Unknown (gave up reading a huge sitemap): not a problem.
    expect(problemsOf({ httpStatus: 200, canonicalOk: true, inSitemap: null })).toEqual([]);
  });

  it("repeats a failed check after 1 h, 6 h and 24 h, then stops", () => {
    const now = new Date("2026-12-10T08:00:00Z");
    const min = (d) => (d ? (d.getTime() - now.getTime()) / 60_000 : null);
    let attempts = 0;
    const delays = [];
    for (let i = 0; i < 4; i++) {
      const set = afterCheck(false, attempts, now);
      delays.push(min(set.indexCheckDueAt));
      attempts = set.indexCheckAttempts;
    }
    expect(delays).toEqual([60, 360, 1440, null]);
    expect(afterCheck(true, 3, now)).toEqual({ indexCheckDueAt: null, indexCheckAttempts: 0 });
  });

  it("tells the customer after two failures in a row, or when no check is coming", () => {
    const live = { status: "published", indexCheckDueAt: new Date(), indexCheckAttempts: 0 };
    const failed = {
      ok: false,
      checkedAt: new Date(),
      details: { problems: [{ code: "noindex" }] },
    };
    expect(indexingState({ ...live, status: "approved" }, null)).toBeNull();
    expect(indexingState(live, null).state).toBe("pending");
    expect(indexingState({ ...live, indexCheckDueAt: null }, null).state).toBe("none");
    expect(indexingState({ ...live, indexCheckAttempts: 1 }, failed).state).toBe("pending");
    const shown = indexingState({ ...live, indexCheckAttempts: REPORT_AFTER_FAILS }, failed);
    expect(shown).toMatchObject({ state: "problem", problems: [{ code: "noindex" }] });
    expect(
      indexingState({ ...live, indexCheckDueAt: null, indexCheckAttempts: 1 }, failed).state,
    ).toBe("problem");
    expect(indexingState(live, { ok: true, checkedAt: new Date() }).state).toBe("ok");
  });
});
