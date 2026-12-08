"use client";
// "Artykuł z Twoich materiałów" (D78, D79): the material form, the topic
// pick, retry and discard.
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import {
  createMaterialAction,
  discardMaterialAction,
  pickTopicAction,
  readFileAction,
  retryMaterialAction,
} from "@/app/app/sites/material-actions.js";
import { Plus, X } from "lucide-react";
import { KdBadge, kdBand, Notice, Panel, Spinner, ui } from "@/components/ui.js";

function MaterialError({ state }) {
  const t = useTranslations("Material");
  if (!state?.error) return null;
  return (
    <span role="alert" className="text-bad text-sm">
      {t(errorKey(t, state.error))}
    </span>
  );
}

const errorKey = (t, code) => (t.has(`errors.${code}`) ? `errors.${code}` : "errors.generic");

/**
 * Which field a server error belongs to (F2): the field shows it and gets
 * focus; anything else shows next to the submit button.
 */
const FIELD_OF = {
  material_short: "text",
  material_long: "text",
  link_invalid: "url",
  link_not_own_site: "url",
  link_description: "description",
  too_many_links: "url",
  title_required: "title",
  date_too_soon: "date",
  date_taken: "date",
};

/** `{ field, row, code }` of a server reply, or null. */
function fieldError(state) {
  if (!state?.error || !FIELD_OF[state.error]) return null;
  return { field: FIELD_OF[state.error], row: state.row ?? 0, code: state.error };
}

/** Error line under a field; its id goes into the field's aria-describedby. */
function FieldError({ id, code }) {
  const t = useTranslations("Material");
  if (!code) return null;
  return (
    <p id={id} className="text-bad text-sm">
      {t(errorKey(t, code))}
    </p>
  );
}

const describedBy = (...ids) => ids.filter(Boolean).join(" ") || undefined;

/** Server error → the field's props and error line; clears when the field is edited. */
function useFieldErrors(state) {
  const [cleared, setCleared] = useState(null);
  const err = fieldError(state);
  const active = err && cleared !== state ? err : null;
  const at = (field, row = 0) =>
    active &&
    active.field === field &&
    (field === "text" || field === "date" || field === "title" || active.row === row)
      ? active.code
      : null;
  return { active, at, clear: () => setCleared(state) };
}

/** Focus the field a new server error belongs to (F2). */
function useFocusError(state, find) {
  useEffect(() => {
    const err = fieldError(state);
    if (!err) return;
    const el = find(err);
    el?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
}

const fmt = (n) => n.toLocaleString("pl-PL");
let nextKey = 1;

// Two panels: the material (main column) and when/how plus the submit
// button (right sidebar from 1280px). Every field is controlled: React 19
// resets a form after its action runs, and a reply with an error must not
// wipe what the customer typed (F1).
export function MaterialForm({ siteId, siteUrl, minDate, min, max, maxLinks, verses }) {
  const t = useTranslations("Material");
  const [state, action, pending] = useActionState(createMaterialAction, null);
  const linkPrefix = originOf(siteUrl);
  const [body, setBody] = useState("");
  const [notes, setNotes] = useState("");
  const [links, setLinks] = useState([{ key: 0, url: linkPrefix, description: "" }]);
  const [date, setDate] = useState("");
  const [onlyMine, setOnlyMine] = useState(false);
  const [file, setFile] = useState(null);
  const [incoming, setIncoming] = useState(null);
  const [reading, startReading] = useTransition();
  const errors = useFieldErrors(state);
  const textRef = useRef(null);
  const dateRef = useRef(null);
  const rowRefs = useRef(new Map());
  useFocusError(state, (e) => {
    if (e.field === "text") return textRef.current;
    if (e.field === "date") return dateRef.current;
    const row = rowRefs.current.get(links[e.row]?.key);
    return e.field === "description" ? row?.description : row?.url;
  });
  const formError = state?.error && !fieldError(state) ? state : null;

  function loadFile(e) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    const fd = new FormData();
    fd.set("siteId", siteId);
    fd.set("file", f);
    setIncoming(null);
    startReading(async () => {
      const out = await readFileAction(null, fd);
      if (out?.ok && body.trim()) {
        // Text already in the field: ask before replacing it (F6).
        setIncoming(out);
        setFile(null);
        return;
      }
      if (out?.ok) setBody(out.text);
      setFile(out);
    });
  }

  function applyIncoming(mode) {
    if (mode === "replace") {
      setBody(incoming.text);
      setFile(incoming);
    } else if (mode === "append") {
      const joined = `${body.trimEnd()}\n\n${incoming.text}`;
      setBody(joined.slice(0, max));
      setFile({ ...incoming, truncated: incoming.truncated || joined.length > max });
    }
    setIncoming(null);
    textRef.current?.focus();
  }

  const setLink = (key, patch) => {
    errors.clear();
    setLinks(links.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  };
  const textError = errors.at("text");
  const dateError = errors.at("date");

  return (
    <form
      action={action}
      noValidate
      className="grid items-start gap-x-12 gap-y-8 xl:grid-cols-[minmax(0,1fr)_22rem]"
    >
      <input type="hidden" name="siteId" value={siteId} />
      <Panel>
        <div className="grid gap-1.5 text-sm">
          <label htmlFor="material-text" className="font-medium">
            {t("form.text")}
          </label>
          <textarea
            ref={textRef}
            id="material-text"
            name="text"
            className={`${ui.textarea} aria-invalid:border-bad`}
            rows={18}
            maxLength={max}
            value={body}
            aria-invalid={textError ? true : undefined}
            aria-describedby={describedBy(textError && "material-text-error", "material-text-hint")}
            onChange={(e) => {
              errors.clear();
              setBody(e.target.value);
            }}
          />
          <FieldError id="material-text-error" code={textError} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span id="material-text-hint" className="text-muted text-xs">
              {t("form.textHint", { min, max: fmt(max) })}
            </span>
            <span className="text-muted text-xs tabular-nums">
              {t("form.count", { count: fmt(body.length), max: fmt(max) })}
            </span>
          </div>
          {verses ? <span className="text-muted text-xs">{t("form.versesHint")}</span> : null}
          <p className="text-muted text-xs">
            {t.rich("form.privacy", {
              link: (c) => (
                <a
                  href="/prywatnosc"
                  target="_blank"
                  className="text-accent-hover font-medium underline-offset-4 hover:underline"
                >
                  {c}
                </a>
              ),
            })}
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <label
              className={`${ui.small} has-[input:focus-visible]:outline-accent cursor-pointer has-[input:disabled]:opacity-50 has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2`}
            >
              {t("form.file")}
              <input
                type="file"
                accept=".txt,.docx,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="sr-only"
                onChange={loadFile}
                disabled={reading || Boolean(incoming)}
              />
            </label>
            {reading ? (
              <span role="status" className="text-muted flex items-center gap-1.5 text-sm">
                <Spinner /> {t("form.fileLoading")}
              </span>
            ) : file?.ok ? (
              <span role="status" className="text-ok text-sm">
                {file.truncated ? t("form.fileTruncated", { max: fmt(max) }) : t("form.fileLoaded")}
              </span>
            ) : (
              <MaterialError state={file} />
            )}
          </div>
          {incoming ? (
            <div
              role="group"
              aria-labelledby="material-file-question"
              className="border-line bg-surface-subtle grid gap-2.5 rounded-md border p-3"
            >
              <p id="material-file-question" className="text-sm">
                {t("form.fileQuestion", { count: fmt(incoming.text.length) })}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={ui.small} onClick={() => applyIncoming("replace")}>
                  {t("form.fileReplace")}
                </button>
                <button type="button" className={ui.small} onClick={() => applyIncoming("append")}>
                  {t("form.fileAppend")}
                </button>
                <button type="button" className={ui.ghost} onClick={() => applyIncoming(null)}>
                  {t("form.fileCancel")}
                </button>
              </div>
            </div>
          ) : null}
        </div>

        <label className="grid gap-1.5 text-sm">
          <span className="font-medium">{t("form.notes")}</span>
          <textarea
            name="notes"
            className={ui.textarea}
            rows={2}
            maxLength={2000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <span className="text-muted text-xs">{t("form.notesHint")}</span>
        </label>

        <fieldset className="grid gap-3 text-sm">
          {/* A legend isn't a grid item: its own margin, no negative pull (J.9). */}
          <legend className={ui.legend}>{t("form.links")}</legend>
          <p className="text-muted text-xs">{t("form.linksHint", { max: maxLinks })}</p>
          {links.map((l, i) => {
            const urlError = errors.at("url", i);
            const descError = errors.at("description", i);
            const urlId = `material-link-${l.key}-url`;
            const descId = `material-link-${l.key}-desc`;
            return (
              <div
                key={l.key}
                className={`grid items-start gap-x-3 gap-y-2 ${
                  links.length > 1
                    ? "sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
                    : "sm:grid-cols-2"
                }`}
              >
                <div className="grid gap-1">
                  <label htmlFor={urlId} className="text-muted text-xs font-medium">
                    {t("form.linkUrl")}
                  </label>
                  <input
                    ref={(el) => rowRef(rowRefs, l.key, "url", el)}
                    id={urlId}
                    name="linkUrl"
                    type="url"
                    inputMode="url"
                    autoComplete="off"
                    className={ui.input}
                    value={l.url}
                    aria-invalid={urlError ? true : undefined}
                    aria-describedby={describedBy(urlError && `${urlId}-error`)}
                    onChange={(e) => setLink(l.key, { url: e.target.value })}
                  />
                  <FieldError id={`${urlId}-error`} code={urlError} />
                </div>
                <div className="grid gap-1">
                  <label htmlFor={descId} className="text-muted text-xs font-medium">
                    {t("form.linkDescription")}
                  </label>
                  <input
                    ref={(el) => rowRef(rowRefs, l.key, "description", el)}
                    id={descId}
                    name="linkDescription"
                    className={ui.input}
                    maxLength={150}
                    value={l.description}
                    placeholder={t("form.linkDescriptionPlaceholder")}
                    aria-invalid={descError ? true : undefined}
                    aria-describedby={describedBy(descError && `${descId}-error`)}
                    onChange={(e) => setLink(l.key, { description: e.target.value })}
                  />
                  <FieldError id={`${descId}-error`} code={descError} />
                </div>
                {links.length > 1 ? (
                  // Removing an unsaved row is a close, not a link (J.3): ghost icon.
                  <button
                    type="button"
                    className={`${ui.icon} sm:mt-[1.375rem] sm:size-9`}
                    aria-label={t("form.removeLinkNamed", { n: i + 1 })}
                    title={t("form.removeLink")}
                    onClick={() => {
                      errors.clear();
                      setLinks(links.filter((x) => x.key !== l.key));
                    }}
                  >
                    <X size={16} strokeWidth={2} aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            );
          })}
          {links.length < maxLinks ? (
            <div>
              {/* Adds a row: a state change, so a small outline button (J.3). */}
              <button
                type="button"
                className={ui.small}
                onClick={() =>
                  setLinks([...links, { key: nextKey++, url: linkPrefix, description: "" }])
                }
              >
                <Plus size={14} strokeWidth={2} aria-hidden="true" />
                {t("form.addLink")}
              </button>
            </div>
          ) : null}
        </fieldset>
      </Panel>

      <div className={ui.sections}>
        <Panel title={t("form.sideTitle")}>
          <div className="grid gap-1.5 text-sm">
            <label htmlFor="material-date" className="font-medium">
              {t("form.date")}
            </label>
            <input
              ref={dateRef}
              id="material-date"
              name="date"
              type="date"
              min={minDate}
              className={ui.input}
              value={date}
              aria-invalid={dateError ? true : undefined}
              aria-describedby={describedBy(
                dateError && "material-date-error",
                "material-date-hint",
              )}
              onChange={(e) => {
                errors.clear();
                setDate(e.target.value);
              }}
            />
            <FieldError id="material-date-error" code={dateError} />
            <span id="material-date-hint" className="text-muted text-xs">
              {t("form.dateHint")}
            </span>
          </div>

          <div className="grid gap-2 text-sm">
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                name="onlyMine"
                className={`${ui.checkbox} mt-0.5`}
                checked={onlyMine}
                onChange={(e) => setOnlyMine(e.target.checked)}
              />
              <span className="grid gap-0.5">
                <span className="font-medium">{t("form.onlyMine")}</span>
                <span className="text-muted text-xs">{t("form.onlyMineHint")}</span>
              </span>
            </label>
            {onlyMine ? <Notice tone="warn">{t("form.onlyMineWarning")}</Notice> : null}
          </div>

          <p className="text-muted text-xs">{t("form.counts")}</p>
          <div className="flex flex-wrap items-center gap-3">
            <button className={ui.primary} disabled={pending || reading}>
              {pending ? <Spinner /> : null}
              {t("form.submit")}
            </button>
            {pending ? null : <MaterialError state={formError} />}
          </div>
        </Panel>

        <Panel title={t("how.title")}>
          <ol className="text-muted grid list-decimal gap-1.5 pl-5 text-sm">
            <li>{t("how.paste")}</li>
            <li>{t("how.topics")}</li>
            <li>{t("how.write")}</li>
            <li>{t("how.review")}</li>
          </ol>
        </Panel>
      </div>
    </form>
  );
}

function rowRef(refs, key, field, el) {
  const row = refs.current.get(key) ?? {};
  row[field] = el;
  if (row.url || row.description) refs.current.set(key, row);
  else refs.current.delete(key);
}

/** "https://example.pl/" of the site, the start of every link (F5). */
function originOf(siteUrl) {
  try {
    return `${new URL(siteUrl).origin}/`;
  } catch {
    return "https://";
  }
}

export function PickTopicForm({ siteId, materialId, suggestions, minDate, wantedDate }) {
  const t = useTranslations("Material");
  const tk = useTranslations("Keywords");
  const [state, action, pending] = useActionState(pickTopicAction, null);
  // The first topic is picked from the start (F9): the button always works.
  const [choice, setChoice] = useState(suggestions.length ? "0" : "own");
  const [title, setTitle] = useState("");
  const [keyword, setKeyword] = useState("");
  const [date, setDate] = useState(wantedDate ?? "");
  const errors = useFieldErrors(state);
  const titleRef = useRef(null);
  const dateRef = useRef(null);
  useFocusError(state, (e) => (e.field === "title" ? titleRef.current : dateRef.current));
  const titleError = errors.at("title");
  const dateError = errors.at("date");
  const formError = state?.error && !fieldError(state) ? state : null;
  return (
    <form action={action} noValidate className="grid gap-4">
      <input type="hidden" name="siteId" value={siteId} />
      <input type="hidden" name="materialId" value={materialId} />
      <div className="grid gap-3" role="radiogroup" aria-label={t("pick.title")}>
        {suggestions.map((s, i) => (
          <label
            key={i}
            className={`border-line hover:bg-ground has-[:checked]:border-accent has-[:checked]:ring-accent/25 grid cursor-pointer gap-1.5 rounded-lg border p-4 has-[:checked]:ring-2`}
          >
            <span className="flex items-start gap-2.5">
              <input
                type="radio"
                name="choice"
                value={String(i)}
                className={`${ui.checkbox} mt-1`}
                checked={choice === String(i)}
                onChange={() => setChoice(String(i))}
              />
              <span className="grid gap-1">
                <span className="text-sm font-semibold">{s.title}</span>
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                  <span>{s.primary_keyword}</span>
                  <span className="text-muted" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-muted">
                    {s.search_volume == null
                      ? t("pick.noData")
                      : t("pick.volume", { volume: s.search_volume.toLocaleString("pl-PL") })}
                  </span>
                  {kdBand(s.keyword_difficulty) ? (
                    <>
                      <span className="text-muted" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-muted">{t("pick.kd")}</span>
                      <KdBadge
                        value={s.keyword_difficulty}
                        label={tk(`kdBand.${kdBand(s.keyword_difficulty)}`)}
                      />
                    </>
                  ) : null}
                  <span className="text-muted" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-muted">
                    {t("pick.words", { count: s.target_word_count })}
                  </span>
                </span>
                {s.angle ? <span className="text-sm">{s.angle}</span> : null}
                {s.clash ? (
                  <span className="text-warn text-sm">{t("pick.clash", { clash: s.clash })}</span>
                ) : null}
              </span>
            </span>
          </label>
        ))}
        <div className="border-line has-[:checked]:border-accent has-[:checked]:ring-accent/25 grid gap-3 rounded-lg border p-4 has-[:checked]:ring-2">
          <label className="flex cursor-pointer items-center gap-2.5">
            <input
              type="radio"
              name="choice"
              value="own"
              className={ui.checkbox}
              checked={choice === "own"}
              onChange={() => setChoice("own")}
            />
            <span className="text-sm font-semibold">{t("pick.own")}</span>
          </label>
          {choice === "own" ? (
            <div className="grid items-start gap-3 sm:grid-cols-2">
              <div className="grid gap-1 text-sm">
                <label htmlFor="pick-title" className="font-medium">
                  {t("pick.ownTitle")}
                </label>
                <input
                  ref={titleRef}
                  id="pick-title"
                  name="title"
                  className={ui.input}
                  maxLength={200}
                  value={title}
                  aria-invalid={titleError ? true : undefined}
                  aria-describedby={describedBy(titleError && "pick-title-error")}
                  onChange={(e) => {
                    errors.clear();
                    setTitle(e.target.value);
                  }}
                />
                <FieldError id="pick-title-error" code={titleError} />
              </div>
              <label className="grid gap-1 text-sm">
                <span className="font-medium">{t("pick.ownKeyword")}</span>
                <input
                  name="keyword"
                  className={ui.input}
                  maxLength={100}
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                />
              </label>
            </div>
          ) : null}
        </div>
      </div>
      <div className="grid max-w-xs gap-1 text-sm">
        <label htmlFor="pick-date" className="font-medium">
          {t("pick.date")}
        </label>
        <input
          ref={dateRef}
          id="pick-date"
          name="date"
          type="date"
          min={minDate}
          value={date}
          className={ui.input}
          aria-invalid={dateError ? true : undefined}
          aria-describedby={describedBy(dateError && "pick-date-error")}
          onChange={(e) => {
            errors.clear();
            setDate(e.target.value);
          }}
        />
        <FieldError id="pick-date-error" code={dateError} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button className={ui.primary} disabled={pending}>
          {pending ? <Spinner /> : null}
          {t("pick.submit")}
        </button>
        {pending ? null : <MaterialError state={formError} />}
      </div>
    </form>
  );
}

export function RetryMaterialButton({ siteId, materialId }) {
  const t = useTranslations("Material");
  const [state, action, pending] = useActionState(retryMaterialAction, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="siteId" value={siteId} />
      <input type="hidden" name="materialId" value={materialId} />
      <button className={ui.secondary} disabled={pending}>
        {t("failed.retry")}
      </button>
      <MaterialError state={state} />
    </form>
  );
}

export function DiscardMaterialButton({ siteId, materialId }) {
  const t = useTranslations("Material");
  const [state, action, pending] = useActionState(discardMaterialAction, null);
  return (
    <form
      action={action}
      className="flex flex-wrap items-center gap-3"
      onSubmit={(e) => {
        if (!window.confirm(t("discardConfirm"))) e.preventDefault();
      }}
    >
      <input type="hidden" name="siteId" value={siteId} />
      <input type="hidden" name="materialId" value={materialId} />
      <button className={ui.linkDanger} disabled={pending}>
        {t("discard")}
      </button>
      <MaterialError state={state} />
    </form>
  );
}
