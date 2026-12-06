// Article Markdown → the HTML pushed to WordPress (publish step, M5). Pure.
//
// Same parser and safety rules as the in-app preview (`renderMarkdown`):
// raw HTML in the Markdown is escaped, only http(s), mailto and relative
// links stay links, inline images are dropped. Differences: no panel
// classes, and links to other sites open in a new tab (`rel="noopener"`,
// no `nofollow`: cited sources are meant to be followed).
//
// [TK] markers and verse placeholders never reach this renderer: the publish
// step refuses a version that still has them (D74; verses are filled in M6).
// Should one slip through it is printed as plain escaped text.
import { createHash } from "node:crypto";
import { Marked } from "marked";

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

function makeRenderer(siteHost) {
  return new Marked({
    gfm: true,
    breaks: false,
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

/** Markdown → post HTML. `siteUrl` decides which links are external. */
export function renderPublishHtml(markdown, { siteUrl } = {}) {
  const marked = makeRenderer(siteUrl ? hostOf(siteUrl) : null);
  return marked.parse(String(markdown ?? ""), { async: false }).trim();
}

export const sha256 = (text) => createHash("sha256").update(String(text)).digest("hex");
