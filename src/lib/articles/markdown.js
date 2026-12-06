// Article Markdown helpers shared by the review screen, the editor and (later)
// the publish step. Pure: no database, safe in tests and client code.
//
// - renderMarkdown: Markdown → HTML for the in-app preview. Uses `marked`,
//   the same parser the Tiptap editor uses (D73), so what the customer sees
//   is what the editor reads. Raw HTML in the Markdown is shown as text and
//   only http(s), mailto and relative links stay links, so AI or customer
//   text can never inject markup into the panel.
// - [TK: …] markers (D74): facts only the customer knows. findTk lists them,
//   resolveTk fills one in or removes its sentence everywhere it appears.
// - Verse placeholders ({{verse:John.3.16}}, {{ref:Rom.8.28-30}}): shown as
//   chips; brokenVerses finds the ones that would block publishing (D22).
import { Marked } from "marked";

export const TK_RE = /\[TK:\s*([^\]\n]*)\]/g;
export const VERSE_RE = /\{\{(verse|ref):([^{}\n]*)\}\}/g;
// OSIS reference: book (optionally numbered), chapter, verse, optional range.
const OSIS = /^[1-4]?[A-Z][A-Za-z]{1,7}\.\d{1,3}\.\d{1,3}(-\d{1,3}(\.\d{1,3})?)?$/;

/** Whether a placeholder's reference has the OSIS shape (D22). */
export const isOsis = (ref) => OSIS.test(String(ref ?? "").trim());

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

const tkExtension = {
  name: "tk",
  level: "inline",
  start: (src) => src.indexOf("[TK:"),
  tokenizer(src) {
    const m = /^\[TK:\s*([^\]\n]*)\]/.exec(src);
    if (m) return { type: "tk", raw: m[0], note: m[1].trim() };
    return undefined;
  },
  renderer: (token) =>
    `<mark class="tk" data-tk="${escapeHtml(token.raw)}">${escapeHtml(token.raw)}</mark>`,
};

const verseExtension = {
  name: "verse",
  level: "inline",
  start: (src) => src.indexOf("{{"),
  tokenizer(src) {
    const m = /^\{\{(verse|ref):([^{}\n]*)\}\}/.exec(src);
    if (m) return { type: "verse", raw: m[0], kind: m[1], ref: m[2].trim() };
    return undefined;
  },
  renderer: (token) => {
    const ok = OSIS.test(token.ref);
    return `<span class="verse${ok ? "" : " verse-broken"}" data-verse="${escapeHtml(token.ref)}" data-kind="${token.kind}">${escapeHtml(token.ref)}</span>`;
  },
};

const preview = new Marked({
  gfm: true,
  breaks: false,
  extensions: [tkExtension, verseExtension],
  renderer: {
    // Raw HTML is shown as text, never rendered.
    html: ({ text }) => escapeHtml(text),
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens);
      const safe = safeHref(href);
      if (!safe) return text;
      const external = /^https?:/i.test(safe);
      return `<a href="${escapeHtml(safe)}"${title ? ` title="${escapeHtml(title)}"` : ""}${external ? ' target="_blank" rel="noopener noreferrer"' : ""}>${text}</a>`;
    },
    // The writer never adds inline images; show the alt text if one slips in.
    image: ({ text }) => escapeHtml(text ?? ""),
  },
});

/** Markdown → HTML for the in-app preview (escaped, see the header). */
export function renderMarkdown(markdown) {
  return preview.parse(String(markdown ?? ""), { async: false });
}

/** Plain text fields of a version that can hold [TK] markers. */
const TEXT_FIELDS = ["title", "metaTitle", "metaDescription", "excerpt"];

function* textsOf(version) {
  for (const f of TEXT_FIELDS) if (version[f]) yield version[f];
  if (version.bodyFormat !== "html" && version.bodyMarkdown) yield version.bodyMarkdown;
  for (const q of Array.isArray(version.faq) ? version.faq : []) {
    if (q?.question) yield q.question;
    if (q?.answer) yield q.answer;
  }
}

/** Distinct [TK] markers left in a version: `[{ raw, note }]`, in text order. */
export function findTk(version) {
  const seen = new Map();
  for (const text of textsOf(version)) {
    for (const m of String(text).matchAll(TK_RE)) {
      if (!seen.has(m[0])) seen.set(m[0], { raw: m[0], note: m[1].trim() });
    }
  }
  return [...seen.values()];
}

// The sentence around position `at`: from after the previous sentence end
// (or line start) to after the next one (or line end).
function sentenceBounds(text, at, len) {
  let start = at;
  while (start > 0) {
    const prev = text[start - 1];
    if (prev === "\n") break;
    if (/\s/.test(prev) && /[.!?…]/.test(text[start - 2] ?? "")) break;
    start -= 1;
  }
  let end = at + len;
  while (end < text.length && text[end] !== "\n") {
    if (/[.!?…]/.test(text[end]) && (end + 1 >= text.length || /\s/.test(text[end + 1]))) {
      end += 1;
      break;
    }
    end += 1;
  }
  return [start, end];
}

function removeSentences(text, raw) {
  let out = String(text);
  for (let i = out.indexOf(raw); i !== -1; i = out.indexOf(raw)) {
    const [s, e] = sentenceBounds(out, i, raw.length);
    out = out.slice(0, s) + out.slice(e).replace(/^[ \t]+/, "");
  }
  return (
    out
      // A list item or paragraph left empty goes too.
      .replace(/^[ \t]*([-*+]|\d+\.)[ \t]*$/gm, "")
      .replace(/[ \t]+$/gm, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

const fill = (text, raw, value) => String(text).split(raw).join(value);

/**
 * The fields to change when a [TK] marker is filled in (`value` a string) or
 * its sentence removed (`value` null). Every copy changes: the FAQ repeats
 * capsule answers word for word. Title-like fields just lose the marker.
 */
export function resolveTk(version, raw, value) {
  const changes = {};
  const v = value == null ? null : String(value).trim();
  for (const f of TEXT_FIELDS) {
    if (version[f]?.includes(raw)) {
      changes[f] = (v == null ? fill(version[f], raw, "") : fill(version[f], raw, v))
        .replace(/\s{2,}/g, " ")
        .trim();
    }
  }
  if (version.bodyFormat !== "html" && version.bodyMarkdown?.includes(raw)) {
    changes.bodyMarkdown =
      v == null ? removeSentences(version.bodyMarkdown, raw) : fill(version.bodyMarkdown, raw, v);
  }
  if (
    Array.isArray(version.faq) &&
    version.faq.some((q) => `${q?.question}${q?.answer}`.includes(raw))
  ) {
    changes.faq = version.faq
      .map((q) => ({
        ...q,
        question:
          v == null ? fill(q.question ?? "", raw, "").trim() : fill(q.question ?? "", raw, v),
        answer: v == null ? removeSentences(q.answer ?? "", raw) : fill(q.answer ?? "", raw, v),
      }))
      .filter((q) => q.question && q.answer);
  }
  return changes;
}

/**
 * Verse placeholders that would block publishing (D22): a reference that is
 * not an OSIS reference, or a "{{" left unclosed. Returns the bad strings.
 */
export function brokenVerses(markdown) {
  const text = String(markdown ?? "");
  const bad = [];
  for (const m of text.matchAll(VERSE_RE)) if (!OSIS.test(m[2].trim())) bad.push(m[0]);
  const stripped = text.replace(VERSE_RE, "");
  for (const m of stripped.matchAll(/\{\{(verse|ref)\b[^\n]{0,40}/g)) bad.push(m[0]);
  return bad;
}

/** Words in Markdown text (for `word_count` on customer versions). */
export function countWords(markdown) {
  const plain = String(markdown ?? "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`|-]+/g, " ");
  return (plain.match(/[\p{L}\p{N}]+(?:[-'][\p{L}\p{N}]+)*/gu) ?? []).length;
}
