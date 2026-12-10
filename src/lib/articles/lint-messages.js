// lintArticle's findings (English, from skills/content-writer) turned into
// keys and values for Polish messages in the editor's "Kontrola jakości"
// (Editor.lint.* in messages/pl.json). Pure. A finding the table doesn't
// know shows as `other` with its raw text; `null` means the customer
// doesn't need to see it (it isn't about their text).
import { describePlaceholder } from "../bible/refs.js";

const RULES = [
  [/^em dash in (\w+): (\d+)/, "emDash", (m) => ({ field: m[1], count: Number(m[2]) })],
  [/^banned phrase: "(.*)"$/, "banned", (m) => ({ phrase: m[1] })],
  [/^forbidden competitor named: "(.*)"$/, "competitor", (m) => ({ name: m[1] })],
  [/^anchor over 3 words: "(.*)"$/, "longAnchor", (m) => ({ anchor: m[1] })],
  [/^generic anchor: "(.*)"$/, "genericAnchor", (m) => ({ anchor: m[1] })],
  [/^link not in sources, internal targets or CTA: (.*)$/, "unknownLink", (m) => ({ url: m[1] })],
  [/^internal links: (\d+)/, "internalLinks", (m) => ({ count: Number(m[1]) })],
  [
    /^only (\d+) of (\d+) available internal links/,
    "fewInternal",
    (m) => ({
      count: Number(m[1]),
      total: Number(m[2]),
    }),
  ],
  [/^no link to any money page/, "moneyPage"],
  [/^body contains an H1/, "h1"],
  [/^TL;DR block missing/, "tldr"],
  [/^reference list at the end \("(.*)"\)/, "referenceList", (m) => ({ heading: m[1] })],
  [/^(\d+) tables/, "tables", (m) => ({ count: Number(m[1]) })],
  [/^faq has (\d+) items/, "faqCount", (m) => ({ count: Number(m[1]) })],
  [/^faq question not found as an H2: "(.*)"$/, "faqHeading", (m) => ({ question: m[1] })],
  [/^H2 capsule ratio (\d+)%/, "capsules", (m) => ({ percent: Number(m[1]) })],
  [/^only (\d+) H2 headings/, "fewHeadings", (m) => ({ count: Number(m[1]) })],
  [
    /^word count (\d+) is more than 15% off target (\d+)/,
    "wordCount",
    (m) => ({
      count: Number(m[1]),
      target: Number(m[2]),
    }),
  ],
  [/^Three Kings: keyword missing from title/, "keywordTitle"],
  [/^Three Kings: keyword missing from first paragraph/, "keywordIntro"],
  [/^Three Kings: keyword in (\d+) H2/, "keywordHeadings", (m) => ({ count: Number(m[1]) })],
  [/^meta_title length (\d+)/, "metaTitle", (m) => ({ count: Number(m[1]) })],
  [/^meta_description length (\d+)/, "metaDescription", (m) => ({ count: Number(m[1]) })],
  [/^slug "/, "slug"],
  // `ref` reads as a person writes it ("J 3,16"), never {{verse:…}} (F20).
  [
    /^invalid verse placeholder: (.*)$/,
    "verse",
    (m) => ({ placeholder: m[1], ref: describePlaceholder(m[1]).label }),
  ],
  [/^plain-text Bible reference found/, "plainVerse"],
  [
    /^verse not found in the Bible text: (\{\{[^}]*\}\})/,
    "verseMissing",
    (m) => ({ placeholder: m[1], ref: describePlaceholder(m[1]).label }),
  ],
  [/^(\d+) verse placeholders \(max 6\)/, "manyVerses", (m) => ({ count: Number(m[1]) })],
  [/^verse placeholders used but the verse preset is off/, "versesOff"],
  [/^(\d+) \[TK\] marker/, "tk", (m) => ({ count: Number(m[1]) })],
  [/^literal HTML entity in body: (.*)$/, "entity", (m) => ({ entity: m[1] })],
  // Not about the customer's text.
  [/^preset requires requires_manual_approval/, null],
  [/^no table;/, null],
  [/^placeholder .* not listed in verse_refs/, null],
];

/** `{ key, values }` for one finding, or null when it isn't shown. */
export function lintMessage(text) {
  const s = String(text ?? "");
  for (const [re, key, values] of RULES) {
    const m = re.exec(s);
    if (m) return key ? { key, values: values ? values(m) : {} } : null;
  }
  return { key: "other", values: { text: s } };
}

/** The findings of a lint check row the customer sees, failures first. */
export function lintMessages(check) {
  if (!check) return [];
  return [...(check.failures ?? []), ...(check.warnings ?? [])].map(lintMessage).filter(Boolean);
}
