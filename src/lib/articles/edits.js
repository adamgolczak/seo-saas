// Repairs as edits (D134): instead of the whole article again, the writer
// returns `{ edits: [{ find, replace }] }` for its previous draft and the
// app applies them here. Pure; the result goes through the same mechanical
// fixes, lint and fact check as any other reply.

/**
 * The instruction for a repair that answers with edits (replaces
 * REPAIR_INSTRUCTION when the previous reply was a whole article JSON).
 */
export const EDIT_INSTRUCTION =
  "Make the smallest changes that fix each failure above and keep everything else word for " +
  "word. For a claim without a supporting source: remove it, or rewrite it so it says only " +
  "what its source says; never add a new source or URL. Do not return the article. Return " +
  'only this JSON object: {"edits": [{"find": "...", "replace": "..."}]}. "find" is a passage ' +
  "copied character for character from your previous reply's title, meta_title, " +
  "meta_description, excerpt, body_markdown or a FAQ question or answer: at least one whole " +
  'sentence, short enough to appear only once in that field. "replace" is its new text, empty ' +
  "to delete it. A passage that is also in the FAQ is changed there too. Edits apply in order.";

const TEXT_FIELDS = ["title", "meta_title", "meta_description", "excerpt", "body_markdown"];

/** Is `text` a writer reply with a whole article (edits need one to apply to)? */
export function isArticleJson(text) {
  try {
    const a = JSON.parse(text);
    return Boolean(a && typeof a === "object" && typeof a.body_markdown === "string");
  } catch {
    return false;
  }
}

/** Does a reply hold edits instead of an article? */
export function isEditReply(reply) {
  return Boolean(reply && Array.isArray(reply.edits) && typeof reply.body_markdown !== "string");
}

const count = (hay, needle) => {
  let n = 0;
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + needle.length)) n += 1;
  return n;
};

/** Replace the one occurrence; a deletion takes one neighbouring space with it. */
function replaceOnce(text, find, replace) {
  const i = text.indexOf(find);
  let start = i;
  let end = i + find.length;
  if (replace === "") {
    if (text[end] === " ") end += 1;
    else if (text[start - 1] === " ") start -= 1;
  }
  return text.slice(0, start) + replace + text.slice(end);
}

/**
 * Apply `edits` to a previous article (writer reply shape). Each `find` is
 * replaced in every text field (and FAQ question or answer) where it occurs
 * exactly once; a field where it occurs more than once is left alone.
 * Returns `{ article, applied, skipped }`; `skipped` lists edits that
 * changed nothing, with the reason.
 */
export function applyEdits(previous, edits) {
  const article = structuredClone(previous);
  article.faq = Array.isArray(article.faq) ? article.faq : [];
  const skipped = [];
  let applied = 0;
  (Array.isArray(edits) ? edits : []).forEach((e, i) => {
    const raw = typeof e?.find === "string" ? e.find : "";
    const replace = typeof e?.replace === "string" ? e.replace : null;
    if (!raw.trim() || replace === null) {
      skipped.push({ edit: i + 1, reason: "malformed" });
      return;
    }
    // A model copying from its JSON text may keep "\n" escapes.
    const candidates = raw.includes("\\n") ? [raw, raw.replaceAll("\\n", "\n")] : [raw];
    let hits = 0;
    let ambiguous = false;
    const tryField = (text) => {
      if (typeof text !== "string") return text;
      for (const find of candidates) {
        const n = count(text, find);
        if (n === 1) {
          hits += 1;
          return replaceOnce(text, find, replace);
        }
        if (n > 1) ambiguous = true;
      }
      return text;
    };
    for (const f of TEXT_FIELDS) article[f] = tryField(article[f]);
    article.faq = article.faq.map((q) =>
      q && typeof q === "object"
        ? { ...q, question: tryField(q.question), answer: tryField(q.answer) }
        : q,
    );
    if (hits) applied += 1;
    else skipped.push({ edit: i + 1, reason: ambiguous ? "not_unique" : "not_found" });
  });
  return { article, applied, skipped };
}
