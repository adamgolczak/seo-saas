// Article Markdown → the HTML pushed to WordPress (publish step, M5). Pure.
//
// Same parser and safety rules as the in-app preview (`renderMarkdown`):
// raw HTML in the Markdown is escaped, only http(s), mailto and relative
// links stay links, inline images are dropped. Differences: no panel
// classes, and links to other sites open in a new tab (`rel="noopener"`,
// no `nofollow`: cited sources are meant to be followed).
//
// Verse placeholders (M6, D106): with `verses` (looked up by the publish
// step, which refuses a version with a reference UBG doesn't have) each is
// filled with the exact text in a marked span, and the translation's credit
// line closes the post once if any verse is quoted. The marks let a WordPress
// edit turn them back into placeholders (`unfillVerses`, SCHEMA.md B10).
// Without `verses` (the import's comparison) a placeholder is printed as
// plain escaped text, like a [TK] marker, which the publish step never sends.
import { createHash } from "node:crypto";
import { Marked } from "marked";
import { verseToHtml } from "../bible/refs.js";

/** Class of the span around a filled verse and of the credit paragraph (B10). */
export const VERSE_CLASS = "seoa-verse";
export const CREDIT_CLASS = "seoa-bible-credit";

const escapeHtml = (s) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

function safeHref(href) {
  const h = String(href ?? "").trim();
  if (/^(https?:|mailto:)/i.test(h)) return h;
  if (/^[/#?]/.test(h) && !h.startsWith("//")) return h;
  return null;
}

const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
};

function verseExtension(verses, translation, used) {
  return {
    name: "verse",
    level: "inline",
    start: (src) => src.indexOf("{{"),
    tokenizer(src) {
      const m = /^\{\{(verse|ref):([^{}\n]*)\}\}/.exec(src);
      if (m) return { type: "verse", raw: m[0], kind: m[1], ref: m[2].trim() };
      return undefined;
    },
    renderer: (token) => {
      const entry = verses.get(token.ref);
      if (!entry) return escapeHtml(token.raw);
      if (token.kind === "verse") used.quoted = true;
      return `<span class="${VERSE_CLASS}" data-verse="${escapeHtml(token.ref)}" data-kind="${token.kind}">${verseToHtml(token.kind, entry, translation)}</span>`;
    },
  };
}

function makeRenderer(siteHost, extensions = []) {
  return new Marked({
    gfm: true,
    breaks: false,
    extensions,
    renderer: {
      html: ({ text }) => escapeHtml(text),
      link({ href, title, tokens }) {
        const text = this.parser.parseInline(tokens);
        const safe = safeHref(href);
        if (!safe) return text;
        const host = /^https?:/i.test(safe) ? hostOf(safe) : null;
        const external = host !== null && host !== siteHost;
        return `<a href="${escapeHtml(safe)}"${title ? ` title="${escapeHtml(title)}"` : ""}${external ? ' target="_blank" rel="noopener"' : ""}>${text}</a>`;
      },
      image: ({ text }) => escapeHtml(text ?? ""),
    },
  });
}

/** The credit paragraph closing a post that quotes the translation. */
export function creditHtml(creditLine, translation = "UBG") {
  return `<p class="${CREDIT_CLASS}" data-translation="${escapeHtml(translation)}"><small>${escapeHtml(creditLine)}</small></p>`;
}

/**
 * Markdown → post HTML. `siteUrl` decides which links are external.
 * `verses` (Map ref → { text, refPl }) fills placeholders; `credit` is the
 * translation's credit line, added when a verse is quoted here or
 * `quotedElsewhere` (a verse only in the FAQ).
 */
export function renderPublishHtml(
  markdown,
  { siteUrl, verses = null, translation = "UBG", credit = null, quotedElsewhere = false } = {},
) {
  const used = { quoted: false };
  const marked = makeRenderer(
    siteUrl ? hostOf(siteUrl) : null,
    verses ? [verseExtension(verses, translation, used)] : [],
  );
  let html = marked.parse(String(markdown ?? ""), { async: false }).trim();
  if (verses && credit && (used.quoted || quotedElsewhere)) {
    html += `\n${creditHtml(credit, translation)}`;
  }
  return html;
}

const PLAIN_PLACEHOLDER = /\{\{(verse|ref):([^{}\n<>]*)\}\}/g;

/**
 * Fill placeholders typed into a WordPress-format (HTML) body: same marked
 * span as Markdown gets. Returns `{ html, quoted }`.
 */
export function fillHtmlBody(html, { verses, translation = "UBG" }) {
  let quoted = false;
  const out = String(html ?? "").replace(PLAIN_PLACEHOLDER, (raw, kind, ref) => {
    const entry = verses?.get(ref.trim());
    if (!entry) return raw;
    if (kind === "verse") quoted = true;
    return `<span class="${VERSE_CLASS}" data-verse="${escapeHtml(ref.trim())}" data-kind="${kind}">${verseToHtml(kind, entry, translation)}</span>`;
  });
  return { html: out, quoted };
}

export const sha256 = (text) => createHash("sha256").update(String(text)).digest("hex");
