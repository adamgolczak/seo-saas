// Mechanical fixes before the lint gate (D70 step 1). The app repairs what
// needs no judgement and `lintArticle` (unchanged) still decides:
//   - em dashes → the Polish spaced half dash ( – )
//   - an H1 in the body: dropped when it repeats the title, otherwise an H2
//   - links to URLs the writer wasn't given, and generic anchors ("tutaj",
//     "kliknij", ...): the link is removed, the words stay (body and FAQ
//     answers)
//   - em dashes also in the image's alt text and category and tag names
// A claim left without its link is caught by the fact check (`no_source`).
// Runs on every writer reply, before the first lint, so an article whose only
// problem is an em dash never costs a retry (agent's call, 2026-12-06).
import { fold } from "../../../skills/content-writer/scripts/lint-article.mjs";

// Same list as GENERIC_ANCHORS in lint-article.mjs (not exported there; the
// gate file stays unchanged, D70).
const GENERIC_ANCHORS = new Set([
  "tutaj",
  "tu",
  "kliknij",
  "kliknij tutaj",
  "link",
  "ten artykul",
  "to badanie",
  "badanie pokazuje",
  "badania pokazuja",
  "zrodlo",
  "wiecej",
  "czytaj wiecej",
  "sprawdz",
  "nasza strona",
  "nasze uslugi",
  "here",
  "click here",
  "this study",
  "research shows",
  "source",
  "learn more",
  "read more",
  "this page",
  "our services",
]);

const v = (f) => (f && typeof f === "object" && "value" in f ? f.value : f);
const bare = (u) => String(u ?? "").replace(/\/$/, "");

/** URLs the article may link to (the same set lintArticle allows). */
export function allowedUrls({ brief = {}, research = {}, internalLinkTargets = [] }) {
  return new Set(
    [
      ...(research.sources ?? []).map((s) => s.url),
      ...internalLinkTargets.map((t) => t.url),
      v(brief.goal?.cta_url),
      ...(v(brief.business?.money_pages) ?? []),
    ]
      .filter(Boolean)
      .map(bare),
  );
}

function dashes(s) {
  if (typeof s !== "string") return s;
  return s.replace(/\s*—\s*/g, " – ");
}

/**
 * Apply the fixes to a writer reply. Returns `{ article, fixes }`: a new
 * object (the input is not changed) and what was changed, e.g.
 * `[{ fix: "em_dash", count: 2 }, { fix: "unlinked", url, anchor }]`.
 */
export function fixMechanical(reply, ctx = {}) {
  const article = structuredClone(reply ?? {});
  const fixes = [];
  if (article.status === "rejected_duplicate") return { article, fixes };

  // Em dashes, everywhere the reader sees text.
  let dashCount = 0;
  const count = (s) => (typeof s === "string" ? s.split("—").length - 1 : 0);
  for (const key of ["title", "meta_title", "meta_description", "excerpt", "body_markdown"]) {
    dashCount += count(article[key]);
    article[key] = dashes(article[key]);
  }
  if (Array.isArray(article.faq)) {
    article.faq = article.faq.map((q) => {
      dashCount += count(q?.question) + count(q?.answer);
      return { ...q, question: dashes(q?.question), answer: dashes(q?.answer) };
    });
  }
  // The image's alt text and category and tag names reach the site too.
  if (article.image && typeof article.image === "object") {
    dashCount += count(article.image.alt_text);
    article.image = { ...article.image, alt_text: dashes(article.image.alt_text) };
  }
  dashCount += count(article.category);
  article.category = dashes(article.category);
  if (Array.isArray(article.tags)) {
    article.tags = article.tags.map((t) => {
      dashCount += count(t);
      return dashes(t);
    });
  }
  if (dashCount) fixes.push({ fix: "em_dash", count: dashCount });

  let body = String(article.body_markdown ?? "");

  // H1 in the body: WordPress renders the title.
  const title = fold(article.title ?? "").trim();
  body = body.replace(/^# (.+)$/gm, (_, text) => {
    const same = fold(text).trim() === title;
    fixes.push({ fix: same ? "h1_removed" : "h1_to_h2", text });
    return same ? "" : `## ${text}`;
  });
  body = body.replace(/^\n+/, "");

  // Links outside the allowed set, and generic anchors (body and FAQ answers).
  const allowed = allowedUrls(ctx);
  const unlink = (text, where) =>
    text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (whole, anchor, url) => {
      if (allowed.size && !allowed.has(bare(url))) {
        fixes.push({ fix: "unlinked", reason: "not_allowed", url, anchor, ...where });
        return anchor;
      }
      if (GENERIC_ANCHORS.has(fold(anchor).trim())) {
        fixes.push({ fix: "unlinked", reason: "generic_anchor", url, anchor, ...where });
        return anchor;
      }
      return whole;
    });
  body = unlink(body, {});
  if (Array.isArray(article.faq)) {
    article.faq = article.faq.map((q) =>
      typeof q?.answer === "string" ? { ...q, answer: unlink(q.answer, { in: "faq" }) } : q,
    );
  }

  article.body_markdown = body;
  if (Array.isArray(article.internal_links)) {
    article.internal_links = article.internal_links.filter((u) => body.includes(u));
  }
  if (Array.isArray(article.sources_cited)) {
    article.sources_cited = article.sources_cited.filter((u) => body.includes(u));
  }
  return { article, fixes };
}
