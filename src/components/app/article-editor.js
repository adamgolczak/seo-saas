"use client";
// The article editor (docs/ux-plan.md 3.4; D22, D29, D73). Centre: title and
// the body in Tiptap over Markdown (verse placeholders and [TK] markers are
// locked chips; a verse chip opens a card with its text and a reference
// field, see verse-chips.js). Rail: SEO with a live Google preview, Publikacja, FAQ and
// Kontrola jakości; the page adds Obraz and Wersje. "Zapisz" (Ctrl S) sends
// only what changed; an unedited body is never re-saved. A conflict keeps
// the customer's changes on screen and can save them on top of the newer
// version. Unsaved changes are guarded when leaving the page.
import { useActionState, useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import {
  Bold,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Heading2,
  Heading3,
  Italic,
  Link as LinkIcon,
  Link2Off,
  List,
  ListOrdered,
  Pilcrow,
  Plus,
  Quote,
  Redo2,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { editorAction, restoreAction } from "@/app/app/sites/article-actions.js";
import { articleExtensions, Markdown } from "@/lib/articles/editor-schema.js";
import { VerseChip, VerseContext, VerseInsert, VerseMenu } from "@/components/app/verse-chips.js";
import { slugify as slugText } from "@/lib/articles/slug.js";
import { Button, Checked, Notice, Panel, Spinner, StatusDot, ui } from "@/components/ui.js";
import { ImageField } from "@/components/app/image-field.js";

const FAQ_MAX = 10;
const TAGS_MAX = 10;
const SAFE_LINK = /^(https?:\/\/\S+|mailto:\S+|\/\S*)$/i;

// Stable keys for reordering: the same on the server and in the browser for
// loaded items, time-based for items added later (in an event handler).
const withKeys = (faq, prefix = "q") => faq.map((q, i) => ({ ...q, key: `${prefix}${i}` }));
const stripKeys = (faq) => faq.map(({ question, answer }) => ({ question, answer }));

/** The editor's form values from a version (nulls as empty strings). */
function formOf(v, image) {
  return {
    title: v.title ?? "",
    slug: v.slug ?? "",
    metaTitle: v.metaTitle ?? "",
    metaDescription: v.metaDescription ?? "",
    excerpt: v.excerpt ?? "",
    faq: withKeys(
      (Array.isArray(v.faq) ? v.faq : []).map((q) => ({
        question: q?.question ?? "",
        answer: q?.answer ?? "",
      })),
    ),
    categoryWpTermId: v.categoryWpTermId ?? null,
    newCategoryName: v.newCategoryName ?? null,
    tagWpTermIds: v.tagWpTermIds ?? [],
    newTagNames: v.newTagNames ?? [],
    authorWpUserId: v.authorWpUserId ?? null,
    featuredMediaId: v.featuredMediaId ?? null,
    imageAlt: image?.altText ?? "",
  };
}

const comparable = (form, k) => (k === "faq" ? stripKeys(form.faq) : form[k]);

/** Only the fields that differ from what was loaded or last saved. */
function changedFields(form, initial) {
  const out = {};
  for (const k of Object.keys(form)) {
    const now = comparable(form, k);
    if (JSON.stringify(now) !== JSON.stringify(comparable(initial, k))) out[k] = now;
  }
  return out;
}

function Counter({ count, max, min = 0 }) {
  const t = useTranslations("Editor");
  const off = count > max || (count > 0 && count < min);
  return (
    <span className={`text-xs tabular-nums ${off ? "text-warn font-semibold" : "text-muted"}`}>
      {t("counter", { count, max })}
    </span>
  );
}

function ToolButton({ label, active, onClick, disabled, children }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active ?? undefined}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`text-ink hover:bg-ground inline-flex size-8 items-center justify-center rounded-md disabled:opacity-40 ${active ? "bg-accent-soft text-accent-hover" : ""}`}
    >
      {children}
    </button>
  );
}

function Toolbar({ editor, verses }) {
  const t = useTranslations("Editor");
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      h2: e.isActive("heading", { level: 2 }),
      h3: e.isActive("heading", { level: 3 }),
      paragraph: e.isActive("paragraph"),
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      bullets: e.isActive("bulletList"),
      numbers: e.isActive("orderedList"),
      quote: e.isActive("blockquote"),
      link: e.isActive("link"),
      href: e.getAttributes("link").href ?? "",
      undo: e.can().undo(),
      redo: e.can().redo(),
    }),
  });
  const [linkOpen, setLinkOpen] = useState(false);
  const [verseOpen, setVerseOpen] = useState(false);
  const [href, setHref] = useState("");
  const [linkError, setLinkError] = useState(false);
  const run = (fn) => () => fn(editor.chain().focus()).run();
  const openLink = () => {
    setHref(state.href);
    setLinkError(false);
    setVerseOpen(false);
    setLinkOpen((o) => !o);
  };
  const openVerse = () => {
    setLinkOpen(false);
    setVerseOpen((o) => !o);
  };
  const applyLink = () => {
    const value = href.trim();
    if (!value) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      setLinkOpen(false);
      return;
    }
    if (!SAFE_LINK.test(value)) {
      setLinkError(true);
      return;
    }
    editor.chain().focus().extendMarkRange("link").setLink({ href: value }).run();
    setLinkOpen(false);
  };

  return (
    // Sticks under the top bar (56px) and the save bar (56px).
    <div className="border-line bg-surface sticky top-28 z-10 grid gap-2 border-b px-2 py-1.5">
      <div
        role="toolbar"
        aria-label={t("toolbar.label")}
        className="flex flex-wrap items-center gap-0.5"
      >
        <ToolButton
          label={t("toolbar.paragraph")}
          active={state.paragraph}
          onClick={run((c) => c.setParagraph())}
        >
          <Pilcrow className="size-4" aria-hidden="true" />
        </ToolButton>
        <ToolButton
          label={t("toolbar.h2")}
          active={state.h2}
          onClick={run((c) => c.toggleHeading({ level: 2 }))}
        >
          <Heading2 className="size-4" aria-hidden="true" />
        </ToolButton>
        <ToolButton
          label={t("toolbar.h3")}
          active={state.h3}
          onClick={run((c) => c.toggleHeading({ level: 3 }))}
        >
          <Heading3 className="size-4" aria-hidden="true" />
        </ToolButton>
        <span className="bg-line mx-1 h-5 w-px" aria-hidden="true" />
        <ToolButton
          label={t("toolbar.bold")}
          active={state.bold}
          onClick={run((c) => c.toggleBold())}
        >
          <Bold className="size-4" aria-hidden="true" />
        </ToolButton>
        <ToolButton
          label={t("toolbar.italic")}
          active={state.italic}
          onClick={run((c) => c.toggleItalic())}
        >
          <Italic className="size-4" aria-hidden="true" />
        </ToolButton>
        <ToolButton label={t("toolbar.link")} active={state.link || linkOpen} onClick={openLink}>
          <LinkIcon className="size-4" aria-hidden="true" />
        </ToolButton>
        <span className="bg-line mx-1 h-5 w-px" aria-hidden="true" />
        <ToolButton
          label={t("toolbar.bullets")}
          active={state.bullets}
          onClick={run((c) => c.toggleBulletList())}
        >
          <List className="size-4" aria-hidden="true" />
        </ToolButton>
        <ToolButton
          label={t("toolbar.numbers")}
          active={state.numbers}
          onClick={run((c) => c.toggleOrderedList())}
        >
          <ListOrdered className="size-4" aria-hidden="true" />
        </ToolButton>
        <ToolButton
          label={t("toolbar.quote")}
          active={state.quote}
          onClick={run((c) => c.toggleBlockquote())}
        >
          <Quote className="size-4" aria-hidden="true" />
        </ToolButton>
        {verses ? (
          <>
            <span className="bg-line mx-1 h-5 w-px" aria-hidden="true" />
            <button
              type="button"
              aria-pressed={verseOpen}
              aria-expanded={verseOpen}
              onMouseDown={(e) => e.preventDefault()}
              onClick={openVerse}
              className={`text-ink hover:bg-ground text-small inline-flex h-8 items-center gap-1.5 rounded-md px-2 font-medium max-sm:h-10 ${verseOpen ? "bg-accent-soft text-accent-hover" : ""}`}
            >
              <BookOpen className="size-4" aria-hidden="true" />
              {t("toolbar.verse")}
            </button>
          </>
        ) : null}
        <span className="bg-line mx-1 h-5 w-px" aria-hidden="true" />
        <ToolButton label={t("toolbar.undo")} disabled={!state.undo} onClick={run((c) => c.undo())}>
          <Undo2 className="size-4" aria-hidden="true" />
        </ToolButton>
        <ToolButton label={t("toolbar.redo")} disabled={!state.redo} onClick={run((c) => c.redo())}>
          <Redo2 className="size-4" aria-hidden="true" />
        </ToolButton>
      </div>
      {linkOpen ? (
        <div className="grid gap-1 pb-1">
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="editor-link">
              {t("linkUrl")}
            </label>
            <input
              id="editor-link"
              className={`${ui.input} h-8 max-w-sm flex-1`}
              value={href}
              placeholder={t("linkPlaceholder")}
              aria-invalid={linkError || undefined}
              autoFocus
              onChange={(e) => setHref(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  applyLink();
                } else if (e.key === "Escape") setLinkOpen(false);
              }}
            />
            <button type="button" className={ui.small} onClick={applyLink}>
              {t("linkApply")}
            </button>
            {state.link ? (
              <button
                type="button"
                className={ui.small}
                onClick={() => {
                  editor.chain().focus().extendMarkRange("link").unsetLink().run();
                  setLinkOpen(false);
                }}
              >
                <Link2Off className="size-3.5" aria-hidden="true" />
                {t("linkRemove")}
              </button>
            ) : null}
          </div>
          {linkError ? <p className="text-bad text-xs">{t("linkBad")}</p> : null}
        </div>
      ) : null}
      {verseOpen ? <VerseInsert editor={editor} onClose={() => setVerseOpen(false)} /> : null}
    </div>
  );
}

/**
 * Category: an existing one, the AI's proposed new one, or a new name the
 * customer types (created in WordPress on publish). A typed name matching an
 * existing category picks that one.
 */
function CategoryField({ form, setForm, options, proposed }) {
  const t = useTranslations("Editor.publish");
  const typedName =
    form.categoryWpTermId == null && form.newCategoryName && form.newCategoryName !== proposed;
  const [typing, setTyping] = useState(Boolean(typedName));
  const value =
    form.categoryWpTermId != null
      ? String(form.categoryWpTermId)
      : typing
        ? "custom"
        : form.newCategoryName
          ? "new"
          : "";
  const settle = () => {
    const name = (form.newCategoryName ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
    const existing = options.categories.find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      setTyping(false);
      setForm((f) => ({ ...f, categoryWpTermId: existing.id, newCategoryName: null }));
    } else setForm((f) => ({ ...f, newCategoryName: name || null }));
  };
  return (
    <div className="grid gap-1.5">
      <label className="grid gap-1.5">
        <span className="text-small font-semibold">{t("category")}</span>
        <select
          className={ui.select}
          value={value}
          onChange={(e) => {
            const v = e.target.value;
            setTyping(v === "custom");
            setForm((f) => ({
              ...f,
              categoryWpTermId: v && v !== "new" && v !== "custom" ? Number(v) : null,
              newCategoryName: v === "new" ? proposed : null,
            }));
          }}
        >
          <option value="">{t("noCategory")}</option>
          {proposed ? <option value="new">{t("newCategory", { name: proposed })}</option> : null}
          {options.categories.map((c) => (
            <option key={c.id} value={String(c.id)}>
              {c.name}
            </option>
          ))}
          <option value="custom">{t("customCategory")}</option>
        </select>
      </label>
      {typing ? (
        <input
          className={ui.input}
          aria-label={t("customCategoryLabel")}
          placeholder={t("customCategoryPlaceholder")}
          maxLength={60}
          value={form.newCategoryName ?? ""}
          onChange={(e) => setForm((f) => ({ ...f, newCategoryName: e.target.value }))}
          onBlur={settle}
          autoFocus
        />
      ) : null}
    </div>
  );
}

function TagsField({ form, setForm, options, disabled }) {
  const t = useTranslations("Editor.publish");
  const [text, setText] = useState("");
  const names = new Map(options.tags.map((tag) => [tag.id, tag.name]));
  const total = form.tagWpTermIds.length + form.newTagNames.length;
  const add = () => {
    const name = text.replace(/\s+/g, " ").trim().slice(0, 60);
    setText("");
    if (!name || total >= TAGS_MAX) return;
    const existing = options.tags.find((tag) => tag.name.toLowerCase() === name.toLowerCase());
    setForm((f) => {
      if (existing) {
        if (f.tagWpTermIds.includes(existing.id)) return f;
        return { ...f, tagWpTermIds: [...f.tagWpTermIds, existing.id] };
      }
      if (f.newTagNames.some((n) => n.toLowerCase() === name.toLowerCase())) return f;
      return { ...f, newTagNames: [...f.newTagNames, name] };
    });
  };
  const chip = (label, isNew, onRemove, key) => (
    <li
      key={key}
      className="bg-neutral-soft inline-flex items-center gap-1 rounded-full py-0.5 pr-1 pl-2.5 text-xs"
    >
      {label}
      {isNew ? <span className="text-muted">· {t("tagNew")}</span> : null}
      <button
        type="button"
        className="hover:bg-line inline-flex size-5 items-center justify-center rounded-full"
        aria-label={t("tagRemove", { name: label })}
        onClick={onRemove}
        disabled={disabled}
      >
        <X className="size-3" aria-hidden="true" />
      </button>
    </li>
  );
  return (
    <div className="grid gap-1.5">
      <label htmlFor="editor-tags" className="text-small font-semibold">
        {t("tags")}
      </label>
      {total ? (
        <ul className="flex flex-wrap gap-1.5">
          {form.tagWpTermIds.map((id) =>
            chip(
              names.get(id) ?? `#${id}`,
              false,
              () =>
                setForm((f) => ({ ...f, tagWpTermIds: f.tagWpTermIds.filter((x) => x !== id) })),
              `id-${id}`,
            ),
          )}
          {form.newTagNames.map((name) =>
            chip(
              name,
              true,
              () =>
                setForm((f) => ({ ...f, newTagNames: f.newTagNames.filter((x) => x !== name) })),
              `new-${name}`,
            ),
          )}
        </ul>
      ) : null}
      {total < TAGS_MAX ? (
        <>
          <input
            id="editor-tags"
            className={ui.input}
            list="editor-tag-options"
            value={text}
            placeholder={t("tagsPlaceholder")}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === ",") {
                e.preventDefault();
                add();
              }
            }}
            onBlur={add}
          />
          <datalist id="editor-tag-options">
            {options.tags.map((tag) => (
              <option key={tag.id} value={tag.name} />
            ))}
          </datalist>
        </>
      ) : (
        <p className="text-muted text-xs">{t("tagsMax", { max: TAGS_MAX })}</p>
      )}
    </div>
  );
}

function FaqField({ form, setForm }) {
  const t = useTranslations("Editor.faq");
  const update = (i, patch) =>
    setForm((f) => ({ ...f, faq: f.faq.map((q, j) => (j === i ? { ...q, ...patch } : q)) }));
  const move = (i, by) =>
    setForm((f) => {
      const faq = [...f.faq];
      [faq[i], faq[i + by]] = [faq[i + by], faq[i]];
      return { ...f, faq };
    });
  return (
    <div className="grid gap-3">
      <p className="text-muted text-xs">{t("hint")}</p>
      <ol className="grid gap-3">
        {form.faq.map((q, i) => (
          <li key={q.key} className="border-line grid gap-1.5 rounded-md border p-2.5">
            <div className="flex items-center gap-1">
              <label htmlFor={`${q.key}-q`} className="text-xs font-semibold">
                {t("question", { n: i + 1 })}
              </label>
              <span className="ml-auto flex">
                <ToolButton label={t("up")} disabled={i === 0} onClick={() => move(i, -1)}>
                  <ChevronUp className="size-4" aria-hidden="true" />
                </ToolButton>
                <ToolButton
                  label={t("down")}
                  disabled={i === form.faq.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ChevronDown className="size-4" aria-hidden="true" />
                </ToolButton>
                <ToolButton
                  label={t("remove")}
                  onClick={() => setForm((f) => ({ ...f, faq: f.faq.filter((_, j) => j !== i) }))}
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </ToolButton>
              </span>
            </div>
            <input
              id={`${q.key}-q`}
              className={ui.input}
              value={q.question}
              maxLength={300}
              onChange={(e) => update(i, { question: e.target.value })}
            />
            <label htmlFor={`${q.key}-a`} className="sr-only">
              {t("answer", { n: i + 1 })}
            </label>
            <textarea
              id={`${q.key}-a`}
              className={ui.textarea}
              rows={3}
              value={q.answer}
              maxLength={3000}
              onChange={(e) => update(i, { answer: e.target.value })}
            />
          </li>
        ))}
      </ol>
      {form.faq.length < FAQ_MAX ? (
        <button
          type="button"
          className={`${ui.small} justify-self-start`}
          onClick={() =>
            setForm((f) => ({
              ...f,
              faq: [...f.faq, ...withKeys([{ question: "", answer: "" }], `n${Date.now()}-`)],
            }))
          }
        >
          <Plus className="size-3.5" aria-hidden="true" />
          {t("add")}
        </button>
      ) : (
        <p className="text-muted text-xs">{t("max", { max: FAQ_MAX })}</p>
      )}
    </div>
  );
}

function LintList({ messages }) {
  const t = useTranslations("Editor");
  if (messages == null) return <p className="text-muted text-sm">{t("quality.afterSave")}</p>;
  if (!messages.length) return <Checked className="text-sm">{t("quality.allGood")}</Checked>;
  return (
    <>
      <p className="text-muted text-xs">{t("quality.intro")}</p>
      <ul className="grid list-disc gap-1.5 pl-4 text-sm">
        {messages.map((m, i) => (
          <li key={`${m.key}-${i}`}>
            {t.has(`lint.${m.key}`) ? t(`lint.${m.key}`, m.values) : m.values?.text}
          </li>
        ))}
      </ul>
    </>
  );
}

export function ArticleEditor({
  siteId,
  articleId,
  siteUrl,
  status,
  editable,
  version,
  lockedHtml,
  wpImage = false,
  lint,
  options,
  authorName,
  reviewHref,
  image,
  imageQuery,
  rail,
  verses = false,
  verseLookup = null,
}) {
  const t = useTranslations("Editor");
  const router = useRouter();
  const locked = version.bodyFormat !== "markdown";
  const [form, setForm] = useState(() => formOf(version, image));
  const [initial, setInitial] = useState(form);
  const [baseVersionId, setBaseVersionId] = useState(version.id);
  const [bodyDirty, setBodyDirty] = useState(false);
  const [result, setResult] = useState(null);
  const [lintMessages, setLintMessages] = useState(lint);
  const [saving, startSaving] = useTransition();
  const initialDoc = useRef(null);
  // Verse chips: what the translation has (F17, F21).
  const [verseInfo, setVerseInfo] = useState(
    () => verseLookup ?? { translation: "UBG", verses: {}, missing: [] },
  );

  const editor = useEditor({
    extensions: [...articleExtensions({ verse: VerseChip }), Markdown],
    content: locked ? "" : (version.bodyMarkdown ?? ""),
    contentType: "markdown",
    immediatelyRender: false,
    editable: editable && !locked,
    editorProps: {
      attributes: {
        class: "article-body min-h-[24rem] px-5 py-4 sm:px-8 outline-none",
        "aria-label": t("bodyLabel"),
      },
    },
    onCreate: ({ editor: e }) => {
      initialDoc.current = e.state.doc;
    },
    onUpdate: ({ editor: e }) => {
      setBodyDirty(initialDoc.current ? !e.state.doc.eq(initialDoc.current) : true);
    },
  });

  const fieldsDirty = Object.keys(changedFields(form, initial)).length > 0;
  const dirty = editable && (fieldsDirty || bodyDirty);

  const save = useCallback(
    (base = baseVersionId) => {
      if (!editable || saving) return;
      const fields = changedFields(form, initial);
      if (bodyDirty && editor && !locked) fields.bodyMarkdown = editor.getMarkdown();
      startSaving(async () => {
        const res = await editorAction({ siteId, articleId, baseVersionId: base, fields });
        setResult(res);
        if (!res.ok) return;
        setBaseVersionId(res.versionId);
        if (res.unchanged) return;
        setInitial(form);
        if (editor) initialDoc.current = editor.state.doc;
        setBodyDirty(false);
        if (res.lint) setLintMessages(res.lint);
        if (res.verses) setVerseInfo(res.verses);
        router.refresh();
      });
    },
    [
      editable,
      saving,
      form,
      initial,
      bodyDirty,
      editor,
      locked,
      siteId,
      articleId,
      baseVersionId,
      router,
    ],
  );

  // Ctrl S / ⌘ S saves.
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  }, [save]);
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Leave-page guard: closing the tab, and links inside the app.
  useEffect(() => {
    if (!dirty) return undefined;
    const message = t("leave");
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    const onClick = (e) => {
      const a = e.target.closest?.("a[href]");
      if (!a || a.target === "_blank" || e.defaultPrevented) return;
      if (!window.confirm(message)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty, t]);

  // "Pokaż w tekście" (F20): select the broken chip (its card opens with the
  // reference field) or the unclosed "{{verse:…" text, and bring it into view.
  const showBroken = (b) => {
    if (!editor) return;
    let found = null;
    editor.state.doc.descendants((node, pos) => {
      if (found) return false;
      if (
        b.closed &&
        node.type.name === "verse" &&
        node.attrs.kind === b.kind &&
        String(node.attrs.ref).trim() === b.ref
      ) {
        found = { node: pos };
      } else if (b.raw && node.isText && node.text.includes(b.raw)) {
        const from = pos + node.text.indexOf(b.raw);
        found = { from, to: from + b.raw.length };
      }
      return !found;
    });
    if (!found) return;
    const chain = editor.chain().focus();
    if (found.node != null) {
      chain.setNodeSelection(found.node).run();
      editor.emit("verseEdit"); // straight into the chip's reference field
    } else chain.setTextSelection({ from: found.from, to: found.to }).run();
    const at = found.node ?? found.from;
    const dom = editor.view.nodeDOM(at) ?? editor.view.domAtPos(at).node;
    const el = dom?.nodeType === 1 ? dom : dom?.parentElement;
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  };

  const verseCtx = {
    siteId,
    lookup: verseInfo,
    addVerse: (ref, entry) =>
      setVerseInfo((v) => ({
        ...v,
        verses: { ...v.verses, [ref]: entry },
        missing: v.missing.filter((m) => m !== ref),
      })),
  };

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const snippetUrl = `${siteUrl.replace(/\/+$/, "")}/${form.slug}`;
  const conflict = result && !result.ok && result.error === "conflict" ? result : null;
  const proposedCategory = initial.newCategoryName ?? version.newCategoryName;

  let message = null;
  if (result?.ok && result.unchanged) message = <Notice>{t("unchanged")}</Notice>;
  else if (result?.ok && result.altOnly) {
    message = (
      <Notice tone="ok">{result.push === "queued" ? t("altPushed") : t("altSaved")}</Notice>
    );
  } else if (result?.ok && result.broken?.length) {
    const broken = [...new Map(result.broken.map((b) => [b.raw ?? b.label, b])).values()];
    message = (
      <div className="bg-bad-soft grid gap-2 rounded-md px-3 py-2 text-sm" role="alert">
        <p className="text-bad">
          {t("broken", {
            count: broken.length,
            refs: broken.map((b) => b.label).join(", "),
          })}
        </p>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {broken.map((b) => (
            <button
              key={b.raw ?? b.label}
              type="button"
              className={`${ui.link} text-xs`}
              onClick={() => showBroken(b)}
            >
              {broken.length > 1 ? t("brokenShowRef", { ref: b.label }) : t("brokenShow")}
            </button>
          ))}
        </div>
      </div>
    );
  } else if (result?.ok) {
    message = (
      <Notice tone="ok">
        {t("saved", { no: result.versionNo })}
        {status === "approved" ? ` ${t("approvalKept")}` : ""}
        {result.push === "queued"
          ? ` ${t("pushed")}`
          : result.push && result.push !== "status"
            ? ` ${t("notPushed")}`
            : ""}
      </Notice>
    );
  } else if (conflict) {
    message = (
      <div className="bg-warn-soft grid gap-2 rounded-md px-3 py-2 text-sm" role="alert">
        <p className="text-ink">{t("conflict")}</p>
        <div className="flex flex-wrap gap-3">
          <a href={reviewHref} target="_blank" rel="noopener" className={`${ui.link} text-xs`}>
            {t("conflictOpen")}
          </a>
          {conflict.currentVersionId ? (
            <button
              type="button"
              className={`${ui.link} text-xs`}
              onClick={() => save(conflict.currentVersionId)}
            >
              {t("conflictSave")}
            </button>
          ) : null}
        </div>
      </div>
    );
  } else if (result && !result.ok) {
    message = (
      <Notice tone="error">
        {t.has(`errors.${result.error}`) ? t(`errors.${result.error}`) : t("errors.generic")}
      </Notice>
    );
  }

  return (
    <div className="grid gap-4">
      {/* Sticks under the shell's 56px top bar (top-0 hid it behind the bar
          once scrolled); white with a rule, like the top bar (J.9). */}
      <div className="bg-surface border-line sticky top-14 z-20 flex h-14 items-center justify-end gap-3 border-b">
        {dirty ? (
          <span className="text-warn flex items-center gap-1.5 text-xs font-medium">
            <StatusDot status="check" />
            {t("unsaved")}
          </span>
        ) : null}
        <Button
          type="button"
          onClick={() => save()}
          loading={saving}
          disabled={!editable || saving}
          title={t("shortcut")}
        >
          {saving ? t("saving") : t("save")}
        </Button>
      </div>
      {message}
      {status === "revising" && editable ? <Notice>{t("revising")}</Notice> : null}
      {status === "published" && editable ? <Notice>{t("publishedNote")}</Notice> : null}

      <fieldset
        disabled={!editable}
        className="3xl:grid-cols-[minmax(0,1fr)_43rem] grid min-w-0 items-start gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1fr)_21rem]"
      >
        <div className="grid min-w-0 gap-4">
          <div className={`${ui.panel} grid gap-1.5 p-4 sm:px-8`}>
            <div className="flex items-baseline justify-between gap-3">
              <label htmlFor="editor-title" className={ui.label}>
                {t("titleLabel")}
              </label>
              <Counter count={form.title.length} max={60} />
            </div>
            <textarea
              id="editor-title"
              rows={1}
              maxLength={200}
              value={form.title}
              onChange={(e) =>
                setForm((f) => ({ ...f, title: e.target.value.replace(/\n/g, " ") }))
              }
              className="article-title field-sizing-content w-full resize-none bg-transparent outline-none"
            />
          </div>

          <div className={`${ui.panel} min-w-0 overflow-clip`}>
            {locked ? (
              <div className="grid gap-4 p-5 sm:p-8">
                <Notice tone="warn">{t("locked")}</Notice>
                <div
                  className="article-body"
                  dangerouslySetInnerHTML={{ __html: lockedHtml ?? "" }}
                />
              </div>
            ) : editor ? (
              <VerseContext value={verseCtx}>
                {editable ? <Toolbar editor={editor} verses={verses} /> : null}
                <EditorContent editor={editor} />
                <VerseMenu editor={editor} editable={editable} />
              </VerseContext>
            ) : (
              <div className="text-muted flex min-h-[24rem] items-center justify-center gap-2 text-sm">
                <Spinner />
              </div>
            )}
          </div>
          {!locked && editable ? (
            <p className="text-muted text-xs">{t(verses ? "chipsHintVerses" : "chipsHint")}</p>
          ) : null}
        </div>

        {/* Ultrawide: the rail splits into two columns (same order when stacked). */}
        <aside className="3xl:grid-cols-2 grid min-w-0 items-start gap-4">
          <div className="grid min-w-0 content-start gap-4">
            <Panel title={t("quality.title")}>
              <LintList messages={lintMessages} />
            </Panel>

            <Panel title={t("seo.title")}>
              <div className="grid gap-1.5">
                <div className="flex items-baseline justify-between gap-3">
                  <label htmlFor="editor-meta-title" className="text-small font-semibold">
                    {t("seo.metaTitle")}
                  </label>
                  <Counter count={form.metaTitle.length} max={60} />
                </div>
                <input
                  id="editor-meta-title"
                  className={ui.input}
                  value={form.metaTitle}
                  maxLength={120}
                  onChange={set("metaTitle")}
                />
                <p className="text-muted text-xs">{t("seo.metaTitleHint")}</p>
              </div>
              <div className="grid gap-1.5">
                <div className="flex items-baseline justify-between gap-3">
                  <label htmlFor="editor-meta-desc" className="text-small font-semibold">
                    {t("seo.metaDescription")}
                  </label>
                  <Counter count={form.metaDescription.length} max={160} min={120} />
                </div>
                <textarea
                  id="editor-meta-desc"
                  className={ui.textarea}
                  rows={3}
                  value={form.metaDescription}
                  maxLength={320}
                  onChange={set("metaDescription")}
                />
                <p className="text-muted text-xs">{t("seo.metaDescriptionHint")}</p>
              </div>
              <div className="grid gap-1.5">
                <div className="flex items-baseline justify-between gap-3">
                  <label htmlFor="editor-slug" className="text-small font-semibold">
                    {t("seo.slug")}
                  </label>
                  <button
                    type="button"
                    className={`${ui.link} text-xs`}
                    onClick={() => setForm((f) => ({ ...f, slug: slugText(f.title) }))}
                  >
                    {t("seo.slugFromTitle")}
                  </button>
                </div>
                <input
                  id="editor-slug"
                  className={ui.input}
                  value={form.slug}
                  maxLength={120}
                  onChange={set("slug")}
                  onBlur={() => setForm((f) => ({ ...f, slug: slugText(f.slug) }))}
                />
                <p className="text-muted text-xs">{t("seo.slugHint")}</p>
              </div>
              <div className="grid gap-1.5">
                <label htmlFor="editor-excerpt" className="text-small font-semibold">
                  {t("seo.excerpt")}
                </label>
                <textarea
                  id="editor-excerpt"
                  className={ui.textarea}
                  rows={3}
                  value={form.excerpt}
                  maxLength={600}
                  onChange={set("excerpt")}
                />
                <p className="text-muted text-xs">{t("seo.excerptHint")}</p>
              </div>
              <div className="border-line grid gap-0.5 rounded-md border p-3">
                <p className={ui.label}>{t("seo.preview")}</p>
                <p className="text-muted truncate text-xs">{snippetUrl}</p>
                <p className="line-clamp-2 text-base leading-snug text-[#1a0dab]">
                  {form.metaTitle || form.title}
                </p>
                {form.metaDescription || form.excerpt ? (
                  <p className="text-muted text-small line-clamp-3">
                    {form.metaDescription || form.excerpt}
                  </p>
                ) : null}
              </div>
            </Panel>

            <Panel title={t("publish.title")}>
              <CategoryField
                form={form}
                setForm={setForm}
                options={options}
                proposed={proposedCategory}
              />
              <TagsField form={form} setForm={setForm} options={options} disabled={!editable} />
              <label className="grid gap-1.5">
                <span className="text-small font-semibold">{t("publish.author")}</span>
                <select
                  className={ui.select}
                  value={form.authorWpUserId != null ? String(form.authorWpUserId) : ""}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      authorWpUserId: e.target.value ? Number(e.target.value) : null,
                    }))
                  }
                >
                  <option value="">{t("publish.noAuthor")}</option>
                  {version.authorWpUserId != null &&
                  !options.authors.some((a) => a.id === version.authorWpUserId) ? (
                    <option value={String(version.authorWpUserId)}>
                      {authorName ?? `#${version.authorWpUserId}`}
                    </option>
                  ) : null}
                  {options.authors.map((a) => (
                    <option key={a.id} value={String(a.id)}>
                      {a.name}
                      {a.roleText ? ` · ${a.roleText}` : ""}
                    </option>
                  ))}
                </select>
              </label>
            </Panel>
          </div>

          <div className="grid min-w-0 content-start gap-4">
            <Panel title={t("faq.title")}>
              <FaqField form={form} setForm={setForm} />
            </Panel>

            <Panel title={t("image.title")}>
              <ImageField
                siteId={siteId}
                articleId={articleId}
                image={image}
                wpImage={wpImage}
                query={imageQuery}
                form={form}
                setForm={setForm}
                editable={editable}
              />
            </Panel>

            {rail}
          </div>
        </aside>
      </fieldset>
    </div>
  );
}

/** "Przywróć jako nową wersję" on an old version (opens the editor on it). */
export function RestoreVersion({ siteId, articleId, baseVersionId, versionId }) {
  const t = useTranslations("Editor");
  const [state, act, pending] = useActionState(restoreAction, null);
  return (
    <form action={act} className="grid gap-2">
      {Object.entries({ siteId, articleId, baseVersionId, versionId }).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <Button type="submit" variant="secondary" loading={pending} className="justify-self-start">
        {t("versions.restore")}
      </Button>
      <p className="text-muted text-xs">{t("versions.restoreHint")}</p>
      {state && !state.ok ? (
        <Notice tone="error">
          {t.has(`errors.${state.error}`) ? t(`errors.${state.error}`) : t("errors.generic")}
        </Notice>
      ) : null}
    </form>
  );
}
