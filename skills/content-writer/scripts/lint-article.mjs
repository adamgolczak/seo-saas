#!/usr/bin/env node
// Hard quality gate for content-writer output. Ported to JavaScript from
// scripts/lint-post.py in NicoSKOOL/the-four-systems (MIT, (c) 2026 Nico Gorrono)
// and extended for Polish, WordPress and verse placeholders.
//
// Usage as a module:
//   import { lintArticle } from "./lint-article.mjs";
//   const { ok, failures, warnings } = lintArticle(article, { brief, job, research, internalLinkTargets });
//
// Usage from the command line (exit 0 = OK, 1 = FAIL, 2 = bad input):
//   node lint-article.mjs article.json context.json
//   where context.json is { brief, job, research, internalLinkTargets }

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const EM_DASH = "\u2014";

const STOPWORDS = new Set([
  // Polish
  "w", "we", "na", "do", "z", "ze", "i", "a", "o", "od", "po", "przy", "dla", "jak",
  "co", "czy", "ile", "sie", "to", "jest", "nie", "za", "pod", "u", "oraz", "lub",
  "najlepszy", "najlepsza", "najlepsze", "jaki", "jaka", "jakie", "kiedy",
  // English
  "how", "to", "for", "in", "the", "a", "an", "of", "your", "best", "what", "is", "and", "or",
]);

const GENERIC_ANCHORS = [
  "tutaj", "tu", "kliknij", "kliknij tutaj", "link", "ten artykul", "to badanie",
  "badanie pokazuje", "badania pokazuja", "zrodlo", "wiecej", "czytaj wiecej",
  "sprawdz", "nasza strona", "nasze uslugi",
  "here", "click here", "this study", "research shows", "source", "learn more",
  "read more", "this page", "our services",
];

// Plain-text Bible references such as "J 3,16", "1 Kor 13:4", "(Rz 8,28)".
const RAW_VERSE_REF = /(?:^|[\s(„"])(?:[1-3]\s?)?[A-ZŁŚŻŹĆ][a-ząćęłńóśźż]{0,4}\.?\s\d{1,3}\s?[,:]\s?\d{1,3}(?:\s?[-–]\s?\d{1,3})?/u;
const VERSE_PLACEHOLDER = /\{\{(verse|ref):([^}]*)\}\}/g;
const VALID_OSIS = /^[1-3]?[A-Z][A-Za-z]{1,5}\.\d{1,3}\.\d{1,3}(-\d{1,3})?$/;

export function fold(s) {
  return String(s ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ł/g, "l");
}

function stem(word) {
  const w = fold(word);
  return w.slice(0, Math.max(4, w.length - 3));
}

export function keywordStems(keyword) {
  return fold(keyword)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !STOPWORDS.has(w))
    .map((w) => (w.length <= 4 ? w : stem(w)));
}

function tokens(text) {
  return fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

function stemHits(stems, text) {
  const toks = tokens(text);
  return stems.filter((s) => toks.some((t) => t.startsWith(s))).length;
}

function fv(field) {
  // Brief values are field objects { value, source, ... }; accept raw values too.
  if (field && typeof field === "object" && "value" in field) return field.value;
  return field;
}

function countWords(md) {
  const text = md
    .replace(VERSE_PLACEHOLDER, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[#*_>`|-]/g, " ");
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

export function lintArticle(article, ctx = {}) {
  const failures = [];
  const warnings = [];
  const { brief = {}, job = {}, research = {}, internalLinkTargets = [] } = ctx;
  const body = String(article.body_markdown ?? "");
  const flags = fv(brief.industry?.preset_flags) ?? brief.industry?.preset_flags ?? {};
  // Text that reaches the site outside the body: FAQ answers (FAQPage
  // schema), the image's alt text and category and tag names (public
  // archive pages).
  const faq = Array.isArray(article.faq) ? article.faq : [];
  const faqAnswers = faq.map((q) => String(q?.answer ?? ""));
  const altText = String(article.image?.alt_text ?? "");
  const termNames = [article.category, ...(Array.isArray(article.tags) ? article.tags : [])]
    .filter((t) => typeof t === "string");

  if (article.status === "rejected_duplicate") {
    return { ok: true, failures, warnings: ["article rejected as duplicate; nothing to lint"] };
  }

  // 1. Em dashes anywhere the reader sees
  for (const [name, value] of Object.entries({
    title: article.title, meta_title: article.meta_title,
    meta_description: article.meta_description, excerpt: article.excerpt, body,
    faq: faq.map((q) => `${q?.question ?? ""}\n${q?.answer ?? ""}`).join("\n"),
    alt_text: altText, category_tags: termNames.join("\n"),
  })) {
    const n = String(value ?? "").split(EM_DASH).length - 1;
    if (n) failures.push(`em dash in ${name}: ${n} (must be 0)`);
  }

  // 2 + 3. Banned phrases and forbidden competitors
  const haystack = fold([
    article.title, article.meta_title, article.meta_description, article.excerpt, body,
    ...faqAnswers, altText, ...termNames,
  ].join("\n"));
  const neverWords = (fv(brief.tone?.say_dont_say) ?? []).map((r) => r?.never).filter(Boolean);
  for (const phrase of [...(fv(brief.brand?.banned_phrases) ?? []), ...neverWords]) {
    const p = fold(phrase).trim();
    if (p && haystack.includes(p)) failures.push(`banned phrase: "${phrase}"`);
  }
  for (const name of fv(brief.brand?.competitor_names_forbidden) ?? []) {
    const n = fold(name).trim();
    if (n && new RegExp(`(^|[^\\p{L}])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u").test(haystack)) {
      failures.push(`forbidden competitor named: "${name}"`);
    }
  }

  // 4 + 5. Links: anchor length, generic anchors, allowed URLs only
  const allowed = new Set([
    ...(research.sources ?? []).map((s) => s.url),
    ...internalLinkTargets.map((t) => t.url),
    fv(brief.goal?.cta_url),
    ...(fv(brief.business?.money_pages) ?? []),
  ].filter(Boolean).map((u) => u.replace(/\/$/, "")));
  const links = [...body.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)];
  for (const [, anchor, url] of links) {
    const words = tokens(anchor).filter((w) => !/^\d+$/.test(w));
    if (words.length > 3) failures.push(`anchor over 3 words: "${anchor}"`);
    if (GENERIC_ANCHORS.includes(fold(anchor).trim())) failures.push(`generic anchor: "${anchor}"`);
    if (allowed.size && !allowed.has(url.replace(/\/$/, ""))) {
      failures.push(`link not in sources, internal targets or CTA: ${url}`);
    }
  }
  for (const answer of faqAnswers) {
    for (const [, , url] of answer.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)) {
      if (allowed.size && !allowed.has(url.replace(/\/$/, ""))) {
        failures.push(`link in faq answer not in sources, internal targets or CTA: ${url}`);
      }
    }
  }
  const internalCount = links.filter(([, , url]) =>
    internalLinkTargets.some((t) => t.url.replace(/\/$/, "") === url.replace(/\/$/, ""))).length;
  if (internalLinkTargets.length >= 3 && (internalCount < 3 || internalCount > 5)) {
    failures.push(`internal links: ${internalCount} (need 3 to 5)`);
  } else if (internalLinkTargets.length < 3 && internalCount < internalLinkTargets.length) {
    warnings.push(`only ${internalCount} of ${internalLinkTargets.length} available internal links used`);
  }

  // Money pages: at least one link to a page that earns money
  const moneyPages = (fv(brief.business?.money_pages) ?? []).map((u) => u.replace(/\/$/, ""));
  if (moneyPages.length && !links.some(([, , url]) => moneyPages.includes(url.replace(/\/$/, "")))) {
    failures.push("no link to any money page (brief.business.money_pages)");
  }

  // 6. Structure: no H1, TL;DR first, no reference list at the end
  if (/^# /m.test(body)) failures.push("body contains an H1; WordPress renders the title");
  const firstBlock = body.trim().split(/\n\s*\n/)[0] ?? "";
  const tldrLabel = /^\*\*[^*]+:?\*\*:?\s*$/.test(firstBlock.split("\n")[0].trim());
  const tldrBullets = body.trim().split(/\n\s*\n/).slice(0, 2).join("\n")
    .split("\n").filter((l) => /^\s*[-*] /.test(l)).length;
  if (!tldrLabel || tldrBullets < 3 || tldrBullets > 5) {
    failures.push(`TL;DR block missing or malformed (label ${tldrLabel ? "ok" : "missing"}, ${tldrBullets} bullets, need 3 to 5)`);
  }
  const h2s = [...body.matchAll(/^## (.+)$/gm)].map((m) => m[1].trim());
  if (h2s.length && /zrodla|bibliografia|przypisy|sources|references/.test(fold(h2s.at(-1)))) {
    failures.push(`reference list at the end ("${h2s.at(-1)}"); cite inline instead`);
  }

  // One table per article (rule of one)
  const tables = body.split(/\n\s*\n/).filter((b) => /^\s*\|.*\|\s*\n\s*\|[\s:|-]+\|/.test(b)).length;
  if (tables > 1) failures.push(`${tables} tables (max 1)`);
  if (tables === 0) warnings.push("no table; fine only if nothing in the topic fits a grid");

  // FAQ for schema: 3 to 6 items, each question an H2 of the article and
  // each answer the article's own words (structured data must match the page)
  if (faq.length < 3 || faq.length > 6) failures.push(`faq has ${faq.length} items (need 3 to 6)`);
  const plain = (s) => fold(String(s ?? "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1"))
    .replace(/[*_`>]/g, "").replace(/\s+/g, " ").trim();
  const bodyPlain = plain(body);
  for (const item of faq) {
    if (!h2s.some((h) => fold(h) === fold(item?.question).trim())) {
      failures.push(`faq question not found as an H2: "${item?.question}"`);
    }
    const answer = plain(item?.answer);
    if (answer && !bodyPlain.includes(answer)) {
      failures.push(`faq answer not found word for word in the body: "${item?.question}"`);
    }
  }

  // 7. Capsule ratio
  if (h2s.length >= 3) {
    const ratio = h2s.filter((h) => h.endsWith("?")).length / h2s.length;
    if (ratio < 0.55 || ratio > 0.75) {
      failures.push(`H2 capsule ratio ${Math.round(ratio * 100)}% (target 60 to 70%)`);
    }
  } else {
    warnings.push(`only ${h2s.length} H2 headings`);
  }

  // 8. Word count
  const actual = countWords(body);
  const target = Number(job.target_word_count) || 0;
  if (target && Math.abs(actual - target) / target > 0.15) {
    failures.push(`word count ${actual} is more than 15% off target ${target}`);
  }

  // 9. Three Kings (inflection-tolerant)
  const stems = keywordStems(job.primary_keyword ?? "");
  if (stems.length) {
    const need = stems.length;
    const firstPara = body.split(/\n\s*\n/).map((c) => c.trim())
      .find((c) => c && !/^(#|[-*] |\*\*|\||>)/.test(c)) ?? "";
    if (stemHits(stems, article.title) < need) failures.push("Three Kings: keyword missing from title");
    if (stemHits(stems, firstPara) < need) failures.push("Three Kings: keyword missing from first paragraph");
    const h2Need = Math.max(1, Math.ceil(need / 2));
    const h2Hits = h2s.filter((h) => stemHits(stems, h) >= h2Need).length;
    if (h2Hits < 2) failures.push(`Three Kings: keyword in ${h2Hits} H2 (need at least 2)`);
  }

  // 10. Meta fields and slug
  const mt = String(article.meta_title ?? "");
  const md = String(article.meta_description ?? "");
  if (!mt || mt.length > 60) failures.push(`meta_title length ${mt.length} (max 60)`);
  if (md.length < 120 || md.length > 160) failures.push(`meta_description length ${md.length} (120 to 160)`);
  if (!/^[a-z0-9]+(-[a-z0-9]+){1,7}$/.test(String(article.slug ?? ""))) {
    failures.push(`slug "${article.slug}" must be lowercase ASCII words joined by hyphens`);
  }

  // 11. Verse placeholders
  const placeholders = [...body.matchAll(VERSE_PLACEHOLDER)];
  const bodyNoPlaceholders = body.replace(VERSE_PLACEHOLDER, " ");
  if (flags.verse_placeholders) {
    for (const [, , ref] of placeholders) {
      if (!VALID_OSIS.test(ref.trim())) failures.push(`invalid verse placeholder: {{…:${ref}}}`);
    }
    if (RAW_VERSE_REF.test(bodyNoPlaceholders)) {
      failures.push("plain-text Bible reference found; use {{verse:…}} or {{ref:…}} placeholders");
    }
    const listed = new Set((article.verse_refs ?? []).map((r) => String(r).replace(/[{}]/g, "")));
    for (const [whole] of placeholders) {
      if (!listed.has(whole.replace(/[{}]/g, ""))) warnings.push(`placeholder ${whole} not listed in verse_refs`);
    }
    if (placeholders.length > 6) failures.push(`${placeholders.length} verse placeholders (max 6)`);
  } else if (placeholders.length) {
    failures.push("verse placeholders used but the verse preset is off");
  }
  if ((flags.force_manual_approval || flags.verse_placeholders) && !article.requires_manual_approval) {
    failures.push("preset requires requires_manual_approval: true");
  }

  // 12. TK markers are not failures, but the customer must see them
  const tks = (body.match(/\[TK:[^\]]*\]/g) ?? []).length;
  if (tks) warnings.push(`${tks} [TK] marker(s) need the customer's confirmation`);

  return { ok: failures.length === 0, failures, warnings, word_count: actual };
}

// CLI
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [articlePath, ctxPath] = process.argv.slice(2);
  if (!articlePath) {
    console.error("Usage: node lint-article.mjs article.json [context.json]");
    process.exit(2);
  }
  try {
    const article = JSON.parse(readFileSync(articlePath, "utf8"));
    const ctx = ctxPath ? JSON.parse(readFileSync(ctxPath, "utf8")) : {};
    const result = lintArticle(article, ctx);
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.ok ? 0 : 1);
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(2);
  }
}
