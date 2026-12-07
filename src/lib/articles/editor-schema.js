// The article editor's document schema (D73): Tiptap 3 extensions shared by
// the browser editor and the round-trip test. Pure (no React, no DOM), so the
// same list parses and saves Markdown in Node through MarkdownManager.
//
// What the editor holds is what the writer produces: H2 to H4, paragraphs,
// bold, italic, lists, links, quotes, one table, plus two inline atoms:
// - verse placeholders ({{verse:John.3.16}}, {{ref:Rom.8.28-30}}): chips that
//   can be moved or deleted but not typed into (docs/ux-plan.md 3.4);
// - [TK: …] markers (D74): chips the customer replaces with the fact.
// Markdown the toolbar doesn't offer (code, strike, rules) still round-trips.
import { Node } from "@tiptap/core";
import { Markdown, MarkdownManager } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { isOsis } from "./markdown.js";
import { refLabel } from "../bible/refs.js";

const VERSE_START = /^\{\{(verse|ref):([^{}\n]*)\}\}/;
const TK_START = /^\[TK:\s*([^\]\n]*)\]/;

export const Verse = Node.create({
  name: "verse",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      kind: { default: "verse" },
      ref: { default: "" },
    };
  },

  parseHTML() {
    return [
      {
        tag: "span[data-verse]",
        getAttrs: (el) => ({
          kind: el.getAttribute("data-kind") === "ref" ? "ref" : "verse",
          ref: el.getAttribute("data-verse") ?? "",
        }),
      },
    ];
  },

  renderHTML({ node }) {
    return [
      "span",
      {
        "data-verse": node.attrs.ref,
        "data-kind": node.attrs.kind,
        class: isOsis(node.attrs.ref) ? "verse" : "verse verse-broken",
      },
      // Read as "J 3,16", never the OSIS code (F17); the ref is in data-verse.
      refLabel(node.attrs.ref) || "…",
    ];
  },

  renderText: ({ node }) => `{{${node.attrs.kind}:${node.attrs.ref}}}`,

  markdownTokenizer: {
    name: "verse",
    level: "inline",
    start: (src) => src.indexOf("{{"),
    tokenize(src) {
      const m = VERSE_START.exec(src);
      if (!m) return undefined;
      return { type: "verse", raw: m[0], kind: m[1], ref: m[2] };
    },
  },

  parseMarkdown: (token) => ({
    type: "verse",
    attrs: { kind: token.kind, ref: token.ref },
  }),

  renderMarkdown: (node) => `{{${node.attrs?.kind ?? "verse"}:${node.attrs?.ref ?? ""}}}`,
});

export const Tk = Node.create({
  name: "tk",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return { raw: { default: "[TK: ]" } };
  },

  parseHTML() {
    return [{ tag: "mark[data-tk]", getAttrs: (el) => ({ raw: el.getAttribute("data-tk") }) }];
  },

  renderHTML({ node }) {
    return ["mark", { "data-tk": node.attrs.raw, class: "tk" }, node.attrs.raw];
  },

  renderText: ({ node }) => node.attrs.raw,

  markdownTokenizer: {
    name: "tk",
    level: "inline",
    start: (src) => src.indexOf("[TK:"),
    tokenize(src) {
      const m = TK_START.exec(src);
      if (!m) return undefined;
      return { type: "tk", raw: m[0] };
    },
  },

  parseMarkdown: (token) => ({ type: "tk", attrs: { raw: token.raw } }),

  renderMarkdown: (node) => node.attrs?.raw ?? "",
});

/** The extensions of the article body; `overrides` swap in node views. */
export function articleExtensions({ verse = Verse, tk = Tk, link = {} } = {}) {
  return [
    StarterKit.configure({
      heading: { levels: [2, 3, 4] },
      underline: false,
      trailingNode: false,
      link: {
        openOnClick: false,
        autolink: false,
        linkOnPaste: true,
        protocols: ["mailto"],
        ...link,
      },
    }),
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
    verse,
    tk,
  ];
}

let manager;

/** Markdown → editor JSON and back, without an editor (tests, server). */
export function markdownManager() {
  manager ??= new MarkdownManager({ extensions: [...articleExtensions(), Markdown] });
  return manager;
}

export { Markdown };
