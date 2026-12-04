// HTML → the visible text the brief builder reads, plus the few technical
// signals onboarding records (JSON-LD present, noindex, canonical).
// Headings become "## ", list items "- ", blocks are separated by lines.
import { NodeType, parse } from "node-html-parser";

const DROP = "script,style,noscript,svg,iframe,template,canvas,object,embed,video,audio,select,map";
// Site chrome: dropped on every page but the homepage, where the header and
// footer often carry the phone number, address and opening hours.
const CHROME = "header,nav,footer,aside,[role=navigation],[role=banner],[role=contentinfo]";
const NAV = "nav,[role=navigation]";

const BLOCK = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "dd",
  "div",
  "dl",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "header",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "tbody",
  "td",
  "th",
  "thead",
  "tr",
  "ul",
]);

function walk(node, out) {
  if (node.nodeType === NodeType.TEXT_NODE) {
    out.push(node.text);
    return;
  }
  if (node.nodeType !== NodeType.ELEMENT_NODE) return;
  const tag = node.rawTagName?.toLowerCase();
  if (tag === "br") {
    out.push("\n");
    return;
  }
  if (/^h[1-6]$/.test(tag)) {
    const text = node.text.replace(/\s+/g, " ").trim();
    if (text) out.push(`\n\n## ${text}\n\n`);
    return;
  }
  if (tag === "li") out.push("\n- ");
  else if (BLOCK.has(tag)) out.push("\n");
  else if (tag === "a" || tag === "button") out.push(" "); // menus written without spaces
  for (const child of node.childNodes) walk(child, out);
  if (BLOCK.has(tag) || tag === "li") out.push("\n");
  else if (tag === "a" || tag === "button") out.push(" ");
}

/** Tidy whitespace and drop lines repeated many times (cookie and menu leftovers). */
export function tidyText(raw) {
  const lines = raw
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => l.replace(/[ \t ​]+/g, " ").trim());
  const seen = new Map();
  const out = [];
  for (const line of lines) {
    if (line === "" || line === "-") {
      if (out.length && out.at(-1) !== "") out.push("");
      continue;
    }
    const n = (seen.get(line) ?? 0) + 1;
    seen.set(line, n);
    if (n > 2 && line.length < 80) continue;
    out.push(line);
  }
  return out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^(- .*)\n\n(?=- )/gm, "$1\n")
    .trim();
}

const looksLikeCookieBanner = (el) => {
  const attrs = `${el.getAttribute("id") ?? ""} ${el.getAttribute("class") ?? ""}`.toLowerCase();
  return /cookie|gdpr|rodo|consent/.test(attrs);
};

/**
 * Extract a page. `isHome` keeps header and footer (contact details).
 * Returns { title, text, links, jsonLdCount, noindex, canonical, lang }.
 */
export function extractPage(html, { baseUrl, isHome = false } = {}) {
  const root = parse(html, { comment: false });

  const jsonLdCount = root.querySelectorAll('script[type="application/ld+json"]').length;
  const robots = root.querySelector('meta[name="robots"]')?.getAttribute("content") ?? "";
  const canonicalHref = root.querySelector('link[rel="canonical"]')?.getAttribute("href");
  const lang = root.querySelector("html")?.getAttribute("lang") ?? null;
  const title =
    root.querySelector("title")?.text.replace(/\s+/g, " ").trim() ||
    root.querySelector('meta[property="og:title"]')?.getAttribute("content")?.trim() ||
    root.querySelector("h1")?.text.replace(/\s+/g, " ").trim() ||
    null;

  const links = [];
  for (const a of root.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href");
    if (!href || href.startsWith("#") || /^(mailto|tel|javascript):/i.test(href)) continue;
    try {
      const u = new URL(href, baseUrl);
      u.hash = "";
      links.push({ url: u.toString(), text: a.text.replace(/\s+/g, " ").trim().slice(0, 120) });
    } catch {
      // ignore broken hrefs
    }
  }

  const body = root.querySelector("body") ?? root;
  for (const el of body.querySelectorAll(DROP)) el.remove();
  for (const el of body.querySelectorAll(isHome ? NAV : CHROME)) el.remove();
  for (const el of body.querySelectorAll("div,section,aside")) {
    if (looksLikeCookieBanner(el)) el.remove();
  }
  // On inner pages, the main content block when the theme marks one.
  const main = isHome
    ? body
    : (body.querySelector("main") ?? body.querySelector("article") ?? body);

  const out = [];
  walk(main, out);
  let canonical = null;
  if (canonicalHref) {
    try {
      canonical = new URL(canonicalHref, baseUrl).toString();
    } catch {
      canonical = null;
    }
  }
  return {
    title,
    text: tidyText(out.join("")),
    links,
    jsonLdCount,
    noindex: /noindex/i.test(robots),
    canonical,
    lang,
  };
}

/** Cut text at a paragraph or sentence boundary near `max` characters. */
export function capText(text, max) {
  if (text.length <= max) return text;
  const slice = text.slice(0, max);
  const cut = Math.max(slice.lastIndexOf("\n\n"), slice.lastIndexOf(". "));
  return `${slice.slice(0, cut > max * 0.6 ? cut + 1 : max).trim()}\n[…]`;
}
