// WordPress post HTML and the article's Markdown (D23, D29). Pure.
//
// An edit made in WordPress comes back as post HTML. It becomes Markdown
// again only when nothing is lost: the HTML is converted, the Markdown is
// rendered the way a push renders it (`renderPublishHtml`), and both are
// compared in a canonical form (tags, the attributes that matter, text with
// spaces collapsed). Anything the Markdown editor can't hold (images,
// galleries, embeds, other blocks, shortcodes, `<!--more-->`, styles,
// classes, wrappers) keeps the HTML exactly as WordPress has it, and the
// editor locks the body (D29).
//
// The block editor's core text blocks (paragraph, heading, list, quote,
// table, separator, code) round-trip: their block comments are dropped, so
// a later push from the app sends plain HTML (WordPress then shows the post
// as one "Classic" block; the text is the same). Posts saved by the classic
// editor without <p> tags get them back first (a small `wpautop`).
//
// `previewHtml` cleans WordPress HTML for the panel: a fixed set of tags, no
// attributes but safe link targets, no scripts, styles, frames or images.
import { NodeType, parse } from "node-html-parser";
import { CREDIT_CLASS, VERSE_CLASS, renderPublishHtml } from "./publish-html.js";

class Unsupported extends Error {}
const no = () => {
  throw new Unsupported("unsupported");
};

const CORE_BLOCKS = new Set([
  "paragraph",
  "heading",
  "list",
  "list-item",
  "quote",
  "table",
  "separator",
  "code",
]);
// Classes the block editor puts on those blocks (nothing a reader sees).
const BLOCK_CLASSES = new Set([
  "wp-block-heading",
  "wp-block-list",
  "wp-block-quote",
  "wp-block-table",
  "wp-block-separator",
  "has-alpha-channel-opacity",
  "wp-block-code",
  "has-fixed-layout",
]);
const BLOCKS = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "blockquote",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "pre",
  "hr",
  "figure",
]);
const ALIAS = { b: "strong", i: "em", s: "del", strike: "del" };
const INLINE = new Set(["strong", "em", "del", "code", "a", "br"]);
const PARSE = { comment: true, blockTextElements: { script: true, noscript: true, style: true } };
// A WordPress shortcode in the text: [gallery ids="1,2"], [/caption].
const SHORTCODE = /\[\/?[a-z][a-z0-9_-]*(?:[\s=][^\]]*)?\]/;
const WS = /[ \t\n\r\f]+/g; // not \s: a non-breaking space stays

const tagOf = (n) => {
  const raw = n.rawTagName?.toLowerCase();
  return ALIAS[raw] ?? raw;
};
const isEl = (n, tag) => n.nodeType === NodeType.ELEMENT_NODE && (!tag || tagOf(n) === tag);
const isBlank = (n) => n.nodeType === NodeType.TEXT_NODE && !n.text.replace(WS, "");
const escapeHtml = (s) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** Drop core block comments; null when another block or comment is there. */
function stripBlockComments(html) {
  let ok = true;
  const out = String(html ?? "").replace(/<!--([\s\S]*?)-->/g, (_, inner) => {
    const m = /^\s*\/?wp:(?:core\/)?([a-z0-9-]+)/.exec(inner);
    if (!m || !CORE_BLOCKS.has(m[1])) ok = false;
    return "";
  });
  return ok ? out : null;
}

const BLOCK_START = /^<(?:p|h[1-6]|ul|ol|blockquote|table|figure|pre|hr|div)\b/i;

/** The classic editor's paragraphs: blank lines → <p>, single newlines → <br>. */
function autop(html) {
  return html
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n/)
    .map((chunk) => {
      const s = chunk.trim();
      if (!s || BLOCK_START.test(s)) return s;
      return `<p>${s.replace(/\n/g, "<br>")}</p>`;
    })
    .filter(Boolean)
    .join("\n");
}

const strayInline = (root) =>
  root.childNodes.some(
    (n) =>
      (n.nodeType === NodeType.TEXT_NODE && !isBlank(n)) ||
      (isEl(n) && !BLOCKS.has(tagOf(n)) && INLINE.has(tagOf(n))),
  );

/** Parsed post HTML ready to convert, or null when it can't round-trip. */
function prepare(html) {
  const stripped = stripBlockComments(html);
  if (stripped == null) return null;
  let root = parse(stripped, PARSE);
  if (strayInline(root)) {
    root = parse(autop(stripped), PARSE);
    if (strayInline(root)) return null;
  }
  return root;
}

function classesOk(el) {
  const c = el.getAttribute("class");
  return !c || c.split(/\s+/).every((x) => !x || BLOCK_CLASSES.has(x));
}

function checkAttrs(el, tag) {
  for (const key of Object.keys(el.attributes).map((k) => k.toLowerCase())) {
    if (key === "class" && classesOk(el)) continue;
    // Our renderer decides target/rel; the link picker's data-* only help
    // WordPress follow a renamed page.
    if (tag === "a" && ["href", "title", "target", "rel", "data-type", "data-id"].includes(key))
      continue;
    if ((tag === "th" || tag === "td") && key === "align") continue;
    if (tag === "ol" && key === "start") continue;
    no();
  }
}

// ---------------------------------------------------------------------------
// Canonical form: what must be equal for the Markdown to be kept.

function canon(node, inPre = false) {
  if (node.nodeType === NodeType.TEXT_NODE) {
    if (inPre) return escapeHtml(node.text.replace(/\n+$/, ""));
    if (SHORTCODE.test(node.text)) no();
    return escapeHtml(node.text.replace(WS, " "));
  }
  if (node.nodeType === NodeType.COMMENT_NODE) no();
  if (node.nodeType !== NodeType.ELEMENT_NODE) return "";
  const tag = tagOf(node);
  if (!BLOCKS.has(tag) && !INLINE.has(tag)) no();
  checkAttrs(node, tag);
  if (tag === "br") return "<br>";
  if (tag === "hr") return "<hr>";
  if (tag === "figure") {
    // Only as the table block's wrapper.
    const kids = node.childNodes.filter((n) => !isBlank(n));
    if (kids.length !== 1 || !isEl(kids[0], "table")) no();
    return canon(kids[0]);
  }
  let attrs = "";
  if (tag === "a") {
    attrs = ` href="${escapeHtml(node.getAttribute("href") ?? "")}"`;
    if (node.getAttribute("title")) attrs += ` title="${escapeHtml(node.getAttribute("title"))}"`;
  } else if ((tag === "th" || tag === "td") && node.getAttribute("align")) {
    attrs = ` align="${escapeHtml(node.getAttribute("align").toLowerCase())}"`;
  } else if (tag === "ol" && node.getAttribute("start") && node.getAttribute("start") !== "1") {
    attrs = ` start="${escapeHtml(node.getAttribute("start"))}"`;
  }
  let kids = node.childNodes;
  if (tag === "li") {
    // `<li><p>x</p></li>` (a loose list) reads like `<li>x</li>`.
    const ps = kids.filter((n) => isEl(n, "p"));
    if (ps.length === 1) kids = kids.flatMap((n) => (n === ps[0] ? n.childNodes : [n]));
  }
  const inner = kids.map((c) => canon(c, inPre || tag === "pre")).join("");
  return `<${tag}${attrs}>${inner}</${tag}>`;
}

const BLOCK_TAG =
  /\s*(<\/?(?:p|h[1-6]|ul|ol|li|blockquote|table|thead|tbody|tr|th|td|pre|hr|br)\b[^>]*>)\s*/g;

/** Post HTML in canonical form, or null when it holds things Markdown can't. */
export function canonicalHtml(html) {
  try {
    const root = prepare(html);
    if (!root) return null;
    return root.childNodes
      .map((n) => canon(n))
      .join("")
      .replace(BLOCK_TAG, "$1")
      .replace(/<p>(?:\s|\u00a0)*<\/p>/g, "");
  } catch (err) {
    if (err instanceof Unsupported) return null;
    throw err;
  }
}

// ---------------------------------------------------------------------------
// HTML → Markdown for the tags above (the canonical check decides).

const BR = "\u0000";

const escapeText = (s) =>
  s.replace(/[\\`*_[\]<>#|~]/g, "\\$&").replace(/&(?=#?[a-z0-9]+;)/gi, "\\&");

/** Line starts that Markdown would read as a list, heading or rule. */
const escapeLineStart = (line) =>
  line.replace(/^(\d+)([.)])(\s|$)/, "$1\\$2$3").replace(/^([-+=])/, "\\$1");

function wrapMark(inner, mark) {
  if (!inner.trim()) return inner;
  const [, lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner);
  return `${lead}${mark}${core}${mark}${trail}`;
}

function inline(node) {
  if (node.nodeType === NodeType.TEXT_NODE) {
    if (SHORTCODE.test(node.text)) no();
    return escapeText(node.text.replace(WS, " "));
  }
  if (!isEl(node)) return "";
  const tag = tagOf(node);
  if (!INLINE.has(tag)) no();
  checkAttrs(node, tag);
  const inner = () => node.childNodes.map(inline).join("");
  switch (tag) {
    case "br":
      return BR;
    case "strong":
      return wrapMark(inner(), "**");
    case "em":
      return wrapMark(inner(), "*");
    case "del":
      return wrapMark(inner(), "~~");
    case "code": {
      if (node.childNodes.some((n) => isEl(n))) no();
      const text = node.text;
      const run = Math.max(0, ...(text.match(/`+/g) ?? []).map((r) => r.length));
      const fence = "`".repeat(run + 1);
      const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
      return `${fence}${pad}${text}${pad}${fence}`;
    }
    case "a": {
      const href = node.getAttribute("href") ?? "";
      if (/[<>\n]/.test(href)) no();
      const dest = /[\s()]/.test(href) ? `<${href}>` : href;
      const title = node.getAttribute("title");
      const t = title ? ` "${title.replace(/["\\]/g, "\\$&")}"` : "";
      return `[${inner().trim()}](${dest}${t})`;
    }
    default:
      return no();
  }
}

/** Inline nodes → one block's Markdown (lines split only by <br>). */
function inlineBlock(nodes) {
  const text = nodes.map(inline).join("").replace(/ {2,}/g, " ");
  return text
    .split(BR)
    .map((l) => escapeLineStart(l.trim()))
    .join("\\\n")
    .trim();
}

function list(el) {
  const ordered = tagOf(el) === "ol";
  let n = Number.parseInt(el.getAttribute("start") ?? "1", 10) || 1;
  const items = [];
  for (const li of el.childNodes) {
    if (isBlank(li)) continue;
    if (!isEl(li, "li")) no();
    checkAttrs(li, "li");
    const marker = ordered ? `${n++}. ` : "- ";
    const indent = " ".repeat(marker.length);
    const own = [];
    const nested = [];
    if (li.childNodes.filter((k) => isEl(k, "p")).length > 1) no();
    for (const k of li.childNodes) {
      if (isEl(k, "ul") || isEl(k, "ol")) {
        checkAttrs(k, tagOf(k));
        nested.push(list(k));
      } else if (isEl(k, "p")) {
        checkAttrs(k, "p");
        own.push(...k.childNodes);
      } else if (isEl(k) && BLOCKS.has(tagOf(k))) no();
      else own.push(k);
    }
    let item = marker + inlineBlock(own).split("\n").join(`\n${indent}`);
    for (const sub of nested) {
      item += `\n${sub
        .split("\n")
        .map((l) => indent + l)
        .join("\n")}`;
    }
    items.push(item);
  }
  return items.join("\n");
}

const ALIGN = { left: ":---", center: ":---:", right: "---:" };

function table(el) {
  checkAttrs(el, "table");
  const rows = { head: [], body: [] };
  for (const part of el.childNodes) {
    if (isBlank(part)) continue;
    if (isEl(part, "thead") || isEl(part, "tbody")) {
      checkAttrs(part, tagOf(part));
      for (const tr of part.childNodes) {
        if (isBlank(tr)) continue;
        if (!isEl(tr, "tr")) no();
        rows[tagOf(part) === "thead" ? "head" : "body"].push(tr);
      }
    } else no();
  }
  if (rows.head.length !== 1) no();
  const cells = (tr) =>
    tr.childNodes
      .filter((c) => !isBlank(c))
      .map((c) => {
        if (!isEl(c, "th") && !isEl(c, "td")) no();
        checkAttrs(c, tagOf(c));
        const text = inlineBlock(c.childNodes);
        if (text.includes("\n")) no();
        return { text, align: c.getAttribute("align")?.toLowerCase() };
      });
  const head = cells(rows.head[0]);
  const line = (cs) => `| ${cs.map((c) => c.text).join(" | ")} |`;
  return [
    line(head),
    `| ${head.map((c) => ALIGN[c.align] ?? "---").join(" | ")} |`,
    ...rows.body.map((tr) => line(cells(tr))),
  ].join("\n");
}

function fence(pre) {
  checkAttrs(pre, "pre");
  const kids = pre.childNodes.filter((n) => !isBlank(n));
  if (kids.length !== 1 || !isEl(kids[0], "code")) no();
  checkAttrs(kids[0], "code");
  if (kids[0].childNodes.some((n) => isEl(n))) no();
  const text = kids[0].text.replace(/\n+$/, "");
  const run = Math.max(2, ...(text.match(/`+/g) ?? []).map((r) => r.length));
  const f = "`".repeat(run + 1);
  return `${f}\n${text}\n${f}`;
}

function blocks(nodes) {
  const out = [];
  for (const n of nodes) {
    if (isBlank(n)) continue;
    if (!isEl(n)) no();
    const tag = tagOf(n);
    checkAttrs(n, tag);
    if (tag === "p") {
      const s = inlineBlock(n.childNodes);
      if (s.replace(/\u00a0/g, "").trim()) out.push(s);
    } else if (/^h[1-6]$/.test(tag)) {
      const s = inlineBlock(n.childNodes);
      if (s.includes("\n")) no();
      out.push(`${"#".repeat(Number(tag[1]))} ${s.replace(/^\\([-+=])/, "$1")}`);
    } else if (tag === "ul" || tag === "ol") out.push(list(n));
    else if (tag === "blockquote") {
      out.push(
        blocks(n.childNodes)
          .split("\n")
          .map((l) => (l ? `> ${l}` : ">"))
          .join("\n"),
      );
    } else if (tag === "pre") out.push(fence(n));
    else if (tag === "hr") out.push("---");
    else if (tag === "table") out.push(table(n));
    else if (tag === "figure") {
      const kids = n.childNodes.filter((k) => !isBlank(k));
      if (kids.length !== 1 || !isEl(kids[0], "table")) no();
      out.push(table(kids[0]));
    } else no();
  }
  return out.join("\n\n");
}

/** Post HTML → Markdown, or null when the HTML holds things Markdown can't. */
export function wpToMarkdown(html) {
  try {
    const root = prepare(html);
    return root ? blocks(root.childNodes).trim() : null;
  } catch (err) {
    if (err instanceof Unsupported) return null;
    throw err;
  }
}

const hasClass = (el, c) => (el.getAttribute("class") ?? "").split(/\s+/).includes(c);

/**
 * Filled verses back to placeholders and the credit line dropped (M6, B10),
 * so an imported body holds `{{verse:…}}` again and a push fills it with
 * the unchanged text. Whatever was typed inside a verse span is replaced:
 * the licence forbids changing the text. HTML without our marks comes back
 * unchanged.
 */
export function unfillVerses(html) {
  const src = String(html ?? "");
  if (!src.includes(VERSE_CLASS) && !src.includes(CREDIT_CLASS)) return src;
  const root = parse(src, PARSE);
  for (const el of root.querySelectorAll("span[data-verse]")) {
    if (!hasClass(el, VERSE_CLASS)) continue;
    const kind = el.getAttribute("data-kind") === "ref" ? "ref" : "verse";
    const ref = (el.getAttribute("data-verse") ?? "").replace(/[{}\n]/g, "").trim();
    el.replaceWith(`{{${kind}:${ref}}}`);
  }
  for (const el of root.querySelectorAll("p")) if (hasClass(el, CREDIT_CLASS)) el.remove();
  return root.toString();
}

/**
 * The body of a WordPress edit as the version stores it (D29): Markdown when
 * it renders back to the same post, else the HTML untouched. `known`: the
 * Markdown of versions WordPress may still hold unchanged (kept as written,
 * no conversion noise).
 */
export function importBody(html, { siteUrl, known = [] } = {}) {
  const unfilled = unfillVerses(html);
  const target = canonicalHtml(unfilled);
  if (target != null) {
    const render = (md) => canonicalHtml(renderPublishHtml(md, { siteUrl }));
    for (const md of known) if (md && render(md) === target) return markdownBody(md);
    const md = wpToMarkdown(unfilled);
    if (md && render(md) === target) return markdownBody(md);
  }
  return { bodyFormat: "html", bodyMarkdown: null, bodyHtml: String(html ?? "") };
}

const markdownBody = (md) => ({ bodyFormat: "markdown", bodyMarkdown: md, bodyHtml: null });

// ---------------------------------------------------------------------------
// Showing WordPress HTML in the panel

const KEEP = new Set([
  ...BLOCKS,
  "strong",
  "em",
  "del",
  "code",
  "br",
  "u",
  "sub",
  "sup",
  "mark",
  "small",
  "figcaption",
  "tfoot",
  "caption",
  "dl",
  "dt",
  "dd",
]);
const DROP = new Set([
  "script",
  "style",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "noscript",
  "template",
  "svg",
  "math",
  "form",
  "input",
  "button",
  "select",
  "textarea",
  "video",
  "audio",
  "canvas",
  "head",
  "title",
  "link",
  "meta",
  "base",
  "img",
  "picture",
  "source",
]);
const VOID = new Set(["br", "hr"]);

function safeHref(href) {
  const h = String(href ?? "").trim();
  if (/^(https?:|mailto:)/i.test(h)) return h;
  if (/^[/#?]/.test(h) && !h.startsWith("//")) return h;
  return null;
}

function clean(node) {
  if (node.nodeType === NodeType.TEXT_NODE) return escapeHtml(node.text);
  if (!isEl(node)) return "";
  const tag = tagOf(node);
  if (DROP.has(tag)) {
    const alt = tag === "img" ? node.getAttribute("alt")?.trim() : "";
    return alt ? escapeHtml(`[${alt}]`) : "";
  }
  const inner = node.childNodes.map(clean).join("");
  if (tag === "a") {
    const href = safeHref(node.getAttribute("href"));
    return href
      ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener nofollow">${inner}</a>`
      : inner;
  }
  if (!KEEP.has(tag)) return inner; // unknown wrappers (div, span…) keep their text
  return VOID.has(tag) ? `<${tag}>` : `<${tag}>${inner}</${tag}>`;
}

/** WordPress HTML made safe to show in the panel (never pushed anywhere). */
export function previewHtml(html) {
  const root = parse(String(html ?? ""), {
    comment: false,
    blockTextElements: { script: true, noscript: true, style: true },
  });
  return previewBlocks(root.childNodes);
}

/** Top-level nodes as blocks: loose inline runs become <p>, wrappers (div…) are opened. */
function previewBlocks(nodes) {
  const out = [];
  let run = "";
  // Classic-editor posts have no <p> (WordPress adds them when it shows the
  // post, S1): loose text and inline tags become paragraphs the way
  // wpautop makes them, a blank line between paragraphs, a single newline
  // inside one a <br>. Otherwise the panel's block layout would put every
  // inline tag on its own line.
  const flush = () => {
    for (const para of run.replace(/\r\n?/g, "\n").split(/\n[ \t]*\n/)) {
      const text = para.trim();
      if (text) out.push(`<p>${text.replace(/[ \t]*\n[ \t]*/g, "<br>")}</p>`);
    }
    run = "";
  };
  for (const n of nodes) {
    if (n.nodeType === NodeType.TEXT_NODE || (isEl(n) && PREVIEW_INLINE.has(tagOf(n)))) {
      run += clean(n);
    } else if (isEl(n) && !KEEP.has(tagOf(n)) && !DROP.has(tagOf(n))) {
      flush();
      out.push(previewBlocks(n.childNodes));
    } else {
      flush();
      out.push(clean(n));
    }
  }
  flush();
  return out.join("");
}

const PREVIEW_INLINE = new Set([
  ...INLINE,
  "span",
  "sup",
  "sub",
  "u",
  "s",
  "mark",
  "small",
  "abbr",
  "ins",
  "img",
]);

/** The visible text of post HTML (word counts). */
export const htmlText = (html) =>
  parse(String(html ?? ""), { comment: false, blockTextElements: { script: true, style: true } })
    .text;

const ENTITY_RE = /&(?:[a-z][a-z0-9]{1,30}|#\d{1,7}|#x[0-9a-f]{1,6});/gi;

/**
 * HTML entities a reader sees as code ("głębszego &ndash; to"): in post
 * HTML the source holds "&amp;ndash;", in Markdown "&amp;ndash;" renders as
 * the code too. Lint warnings (D22 class), one per distinct entity (F1).
 */
export function entityFindings(v) {
  const text =
    v?.bodyFormat === "markdown"
      ? [
          ...String(v.bodyMarkdown ?? "").matchAll(
            /&amp;((?:[a-z][a-z0-9]{1,30}|#\d{1,7}|#x[0-9a-f]{1,6});)/gi,
          ),
        ]
          .map((m) => `&${m[1]}`)
          .join(" ")
      : htmlText(v?.bodyHtml);
  const found = [...new Set(String(text).match(ENTITY_RE) ?? [])];
  return found.map((e) => `literal HTML entity in body: ${e}`);
}
