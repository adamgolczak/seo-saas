"use client";
// Verse placeholders in the article editor (D. design review, F17 to F21).
// A chip reads as the Polish reference ("J 3,16"), says whether it is a
// quote or a reference only, and shows ✓ once the site's translation (UBG)
// has the verse; a broken one carries a "!" and a dashed border. Selecting a
// chip (click, tap, arrow keys) opens a card under it with the verse text;
// "Zmień" or Enter opens the reference field, which takes Polish input and
// checks it against the translation before anything changes. The toolbar's
// "Werset" button uses the same field to insert a new one.
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
} from "react";
import { useTranslations } from "next-intl";
import { NodeViewWrapper, ReactNodeViewRenderer, useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { NodeSelection } from "@tiptap/pm/state";
import { Check, CircleAlert, Clock3 } from "lucide-react";
import { verseAction } from "@/app/app/sites/article-actions.js";
import { Verse } from "@/lib/articles/editor-schema.js";
import { parseRef, refLabel } from "@/lib/bible/refs.js";
import { Spinner, ui } from "@/components/ui.js";

/**
 * `{ siteId, lookup: { translation, verses: { ref: { label, html } }, missing },
 * addVerse(ref, entry) }` for the chips and the card.
 */
export const VerseContext = createContext(null);

/** ok: the translation has it; broken: bad shape or missing; unchecked: added by paste since the last save. */
export function verseState(ref, lookup) {
  const r = String(ref ?? "").trim();
  if (!parseRef(r)) return "broken";
  if (lookup?.verses?.[r]) return "ok";
  if (lookup?.missing?.includes(r)) return "broken";
  return "unchecked";
}

const selectedVerse = (state) =>
  state.selection instanceof NodeSelection && state.selection.node.type.name === "verse"
    ? state.selection
    : null;

function VerseChipView({ node, selected }) {
  const t = useTranslations("Editor.verse");
  const ctx = useContext(VerseContext);
  const { kind, ref } = node.attrs;
  const key = String(ref ?? "").trim();
  const state = verseState(key, ctx?.lookup);
  const label = ctx?.lookup?.verses?.[key]?.label ?? (refLabel(key) || t("empty"));
  const broken = state === "broken";
  return (
    <NodeViewWrapper
      as="span"
      className={`verse${broken ? " verse-broken" : ""}${selected ? " verse-selected" : ""}`}
      data-verse={ref}
      data-kind={kind}
    >
      {broken ? (
        <>
          <CircleAlert className="verse-icon" aria-hidden="true" />
          <span className="sr-only">{t("brokenSr")} </span>
        </>
      ) : null}
      <span>{label}</span>
      <span className="verse-kind">{t(kind === "ref" ? "kindRef" : "kindQuote")}</span>
      {state === "ok" ? (
        <>
          <Check className="verse-icon verse-check" aria-hidden="true" strokeWidth={2.5} />
          <span className="sr-only">
            {t("checkedSr", { translation: ctx?.lookup?.translation ?? "UBG" })}
          </span>
        </>
      ) : null}
    </NodeViewWrapper>
  );
}

/**
 * The verse node with its chip view. Enter on a selected chip emits
 * "verseEdit" (VerseMenu opens the reference field) instead of replacing it.
 */
export const VerseChip = Verse.extend({
  addNodeView() {
    return ReactNodeViewRenderer(VerseChipView, { as: "span", className: "verse-node" });
  },
  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        if (!editor.isEditable || !selectedVerse(editor.state)) return false;
        editor.emit("verseEdit");
        return true;
      },
    };
  },
});

/**
 * The reference field: Polish input ("J 3,16"), quote or reference only,
 * checked against the translation on submit. `onDone({ ref, kind, label,
 * html, translation })` runs only for a reference the translation has.
 */
export function VerseForm({
  siteId,
  initialInput = "",
  initialKind = "verse",
  submitLabel,
  onDone,
  onCancel,
  autoFocus = false,
}) {
  const t = useTranslations("Editor.verse");
  const translation = useContext(VerseContext)?.lookup?.translation ?? "UBG";
  const id = useId();
  const inputRef = useRef(null);
  const [input, setInput] = useState(initialInput);
  const [kind, setKind] = useState(initialKind === "ref" ? "ref" : "verse");
  const [error, setError] = useState(null);
  const [pending, startCheck] = useTransition();

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  const submit = (e) => {
    e?.preventDefault();
    if (pending) return;
    if (!input.trim()) {
      setError({ error: "empty" });
      inputRef.current?.focus();
      return;
    }
    startCheck(async () => {
      const res = await verseAction({ siteId, input });
      if (!res?.ok) {
        setError(res ?? { error: "generic" });
        inputRef.current?.focus();
        return;
      }
      setError(null);
      onDone({ ...res, kind });
    });
  };

  const errorText = error
    ? t.has(`errors.${error.error}`)
      ? t(`errors.${error.error}`, { ref: error.label ?? input.trim(), translation })
      : t("errors.generic")
    : null;

  return (
    <form
      noValidate
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onCancel();
        }
      }}
      className="grid gap-2.5"
    >
      <div className="grid gap-1">
        <label htmlFor={`${id}-ref`} className="text-[0.8125rem] font-semibold">
          {t("field")}
        </label>
        <input
          ref={inputRef}
          id={`${id}-ref`}
          className={`${ui.input} max-w-xs`}
          value={input}
          placeholder={t("placeholder")}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-err` : `${id}-hint`}
          onChange={(e) => {
            setInput(e.target.value);
            if (error) setError(null);
          }}
        />
        {errorText ? (
          <p id={`${id}-err`} className="text-bad text-xs" role="alert">
            {errorText}
          </p>
        ) : (
          <p id={`${id}-hint`} className="text-muted text-xs">
            {t("hint")}
          </p>
        )}
      </div>
      <fieldset className="grid gap-1">
        <legend className="mb-1 text-[0.8125rem] font-semibold">{t("kindLegend")}</legend>
        {["verse", "ref"].map((k) => (
          <label key={k} className="flex min-h-8 items-center gap-2 text-sm">
            <input
              type="radio"
              name={`${id}-kind`}
              value={k}
              checked={kind === k}
              onChange={() => setKind(k)}
              className={ui.checkbox}
            />
            {t(k === "ref" ? "kindRefLong" : "kindQuoteLong")}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={`${ui.small} border-accent text-accent-hover`}>
          {pending ? <Spinner /> : null}
          {pending ? t("checking") : submitLabel}
        </button>
        <button type="button" className={ui.small} onClick={onCancel}>
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}

function StatusLine({ state, translation }) {
  const t = useTranslations("Editor.verse");
  if (state === "ok") {
    return (
      <span className="text-ok inline-flex items-center gap-1 text-xs font-medium">
        <Check className="size-3.5" aria-hidden="true" strokeWidth={2.5} />
        {t("checked", { translation })}
      </span>
    );
  }
  if (state === "broken") {
    return (
      <span className="text-bad inline-flex items-center gap-1 text-xs font-medium">
        <CircleAlert className="size-3.5" aria-hidden="true" />
        {t("brokenTitle")}
      </span>
    );
  }
  return (
    <span className="text-muted inline-flex items-center gap-1 text-xs font-medium">
      <Clock3 className="size-3.5" aria-hidden="true" />
      {t("uncheckedTitle")}
    </span>
  );
}

function VerseCard({ editor, pos, kind, refText, editable, editing, setEditing }) {
  const t = useTranslations("Editor.verse");
  const ctx = useContext(VerseContext);
  const lookup = ctx?.lookup;
  const translation = lookup?.translation ?? "UBG";
  const key = String(refText ?? "").trim();
  const state = verseState(key, lookup);
  const entry = lookup?.verses?.[key];
  const label = entry?.label ?? (refLabel(key) || t("empty"));
  const missing = state === "broken" && parseRef(key);
  const formOpen = editable && (editing || state === "broken");

  // Close the card: the cursor goes right after the chip.
  const close = () => {
    setEditing(false);
    editor
      .chain()
      .focus()
      .setTextSelection(pos + 1)
      .run();
  };
  const done = (res) => {
    ctx?.addVerse(res.ref, { label: res.label, html: res.html });
    setEditing(false);
    editor
      .chain()
      .focus()
      .command(({ tr }) => {
        tr.setNodeMarkup(pos, undefined, { kind: res.kind, ref: res.ref });
        tr.setSelection(NodeSelection.create(tr.doc, pos));
        return true;
      })
      .run();
  };

  return (
    // The menu plugin sets width: max-content on its box, so the card sets its own.
    <div
      className="grid w-[min(24rem,calc(100vw-3.5rem))] gap-3"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !formOpen) {
          e.preventDefault();
          close();
        }
      }}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-ink text-[0.9375rem] font-semibold">
          {label}
          <span className="text-muted ml-1.5 text-[0.8125rem] font-normal">
            {t(kind === "ref" ? "kindRef" : "kindQuote")}
          </span>
        </p>
        <StatusLine state={state} translation={translation} />
      </div>

      {entry ? (
        <>
          <blockquote
            className="text-ink max-h-48 overflow-y-auto text-[0.9375rem] leading-relaxed"
            // Escaped server-side (verseTextHtml): text plus <em> for added words.
            dangerouslySetInnerHTML={{ __html: `„${entry.html}”` }}
          />
          <p className="text-muted text-xs">
            {t(kind === "ref" ? "refNote" : "quoteNote", { translation })}
          </p>
        </>
      ) : state === "broken" ? (
        <p className="text-ink text-sm">
          {missing
            ? t("missingText", { ref: label, translation })
            : t("brokenText", { ref: key || t("empty") })}
        </p>
      ) : (
        <p className="text-muted text-sm">{t("uncheckedText")}</p>
      )}

      {formOpen ? (
        <div className="border-line border-t pt-3">
          <VerseForm
            siteId={ctx?.siteId}
            initialInput={missing ? label : state === "broken" ? key : label}
            initialKind={kind}
            submitLabel={t("apply")}
            autoFocus={editing}
            onDone={done}
            onCancel={close}
          />
        </div>
      ) : editable ? (
        <div>
          <button type="button" className={ui.small} onClick={() => setEditing(true)}>
            {t("change")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

const showCard = ({ state, view, element }) =>
  Boolean(selectedVerse(state)) && (view.hasFocus() || element.contains(document.activeElement));

/** The card under a selected chip; Enter on the chip opens its reference field. */
export function VerseMenu({ editor, editable }) {
  const sel = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const s = selectedVerse(e.state);
      return s ? { pos: s.from, kind: s.node.attrs.kind, ref: s.node.attrs.ref } : null;
    },
  });
  const [editingKey, setEditingKey] = useState(null);
  const cardKey = sel ? `${sel.pos}:${sel.kind}:${sel.ref}` : null;

  useEffect(() => {
    const open = () => setEditingKey(cardKey);
    editor.on("verseEdit", open);
    return () => {
      editor.off("verseEdit", open);
    };
  }, [editor, cardKey]);

  return (
    <BubbleMenu
      editor={editor}
      pluginKey="verseCard"
      shouldShow={showCard}
      options={{
        strategy: "fixed",
        placement: "bottom-start",
        offset: 8,
        flip: true,
        shift: { padding: 12 },
      }}
      className="bg-surface shadow-float z-30 rounded-xl p-4"
    >
      {sel ? (
        <VerseCard
          key={cardKey}
          editor={editor}
          pos={sel.pos}
          kind={sel.kind}
          refText={sel.ref}
          editable={editable}
          editing={editingKey === cardKey}
          setEditing={(on) => setEditingKey(on ? cardKey : null)}
        />
      ) : null}
    </BubbleMenu>
  );
}

/**
 * The toolbar's "Werset" row: inserts a new placeholder at the cursor (a
 * selected plain-text reference is pre-filled and replaced).
 */
export function VerseInsert({ editor, onClose }) {
  const t = useTranslations("Editor.verse");
  const ctx = useContext(VerseContext);
  const [initial] = useState(() => {
    const { from, to, empty } = editor.state.selection;
    if (empty) return "";
    const text = editor.state.doc.textBetween(from, to, " ").trim();
    return text.length <= 40 ? text : "";
  });
  const done = (res) => {
    ctx?.addVerse(res.ref, { label: res.label, html: res.html });
    onClose();
    editor
      .chain()
      .focus()
      .insertContent({ type: "verse", attrs: { kind: res.kind, ref: res.ref } })
      .command(({ tr }) => {
        // Select the new chip: its card confirms the text that went in.
        const at = tr.selection.from - 1;
        if (tr.doc.nodeAt(at)?.type.name === "verse") {
          tr.setSelection(NodeSelection.create(tr.doc, at));
        }
        return true;
      })
      .run();
  };
  return (
    <div className="grid gap-2 pt-1 pb-2">
      <p className="text-muted text-xs">
        {t("insertIntro", { translation: ctx?.lookup?.translation ?? "UBG" })}
      </p>
      <VerseForm
        siteId={ctx?.siteId}
        initialInput={initial}
        submitLabel={t("insert")}
        autoFocus
        onDone={done}
        onCancel={() => {
          onClose();
          editor.commands.focus();
        }}
      />
    </div>
  );
}
