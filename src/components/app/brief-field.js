"use client";
// One field of the brief review screen: value, where it came from, the
// model's question about it, an editor and "Uzupełnij ponownie (AI)".
import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { saveFieldAction, startBriefAction } from "@/app/app/sites/brief-actions.js";

const input =
  "w-full rounded-md border border-neutral-300 bg-transparent px-3 py-2 text-base outline-none focus:border-neutral-500 dark:border-neutral-700";
const linkButton = "text-sm underline underline-offset-4 disabled:opacity-50";

const lines = (s) =>
  String(s ?? "")
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
const orNull = (s) => (String(s ?? "").trim() ? String(s).trim() : null);

/** Editor state (strings) from a stored value, and back. */
function toDraft(field, value) {
  switch (field.type) {
    case "list":
    case "urls":
      return (value ?? []).join("\n");
    case "items":
      return (value ?? []).map((it) =>
        Object.fromEntries(
          field.item.map((sub) => [
            sub.key,
            sub.type === "list" ? (it[sub.key] ?? []).join("\n") : (it[sub.key] ?? ""),
          ]),
        ),
      );
    case "map":
      return { ...(value ?? {}) };
    case "number":
      return value == null ? "" : String(value);
    default:
      return value ?? "";
  }
}

function fromDraft(field, draft) {
  switch (field.type) {
    case "list":
    case "urls":
      return lines(draft);
    case "items":
      return draft
        .map((it) =>
          Object.fromEntries(
            field.item.map((sub) => [
              sub.key,
              sub.type === "list" ? lines(it[sub.key]) : orNull(it[sub.key]),
            ]),
          ),
        )
        .filter((it) => Object.values(it).some((v) => (Array.isArray(v) ? v.length : v)));
    case "map":
      return Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, String(v ?? "")]));
    case "number":
      return draft === "" ? null : Number(draft);
    case "enum":
      return draft === "" ? null : draft;
    default:
      return orNull(draft);
  }
}

const enumKey = (field) => field.path.split(".").at(-1);

function Display({ field, value }) {
  const t = useTranslations("Brief");
  const empty = <span className="text-muted italic">{t("noValue")}</span>;
  if (value == null || (Array.isArray(value) && !value.length)) return empty;
  switch (field.type) {
    case "list":
      return (
        <ul className="list-disc pl-5">
          {value.map((v, i) => (
            <li key={i}>{v}</li>
          ))}
        </ul>
      );
    case "urls":
      return (
        <ul className="grid gap-1">
          {value.map((v) => (
            <li key={v} className="break-all">
              <a href={v} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                {v}
              </a>
            </li>
          ))}
        </ul>
      );
    case "url":
      return (
        <a
          href={value}
          target="_blank"
          rel="noreferrer"
          className="break-all underline underline-offset-4"
        >
          {value}
        </a>
      );
    case "enum":
      return <span>{t(`enums.${enumKey(field)}.${value}`)}</span>;
    case "items":
      return (
        <ul className="grid gap-2">
          {value.map((it, i) => (
            <li
              key={i}
              className="rounded-md border border-neutral-200 p-2 dark:border-neutral-800"
            >
              {field.item.map((sub) =>
                it[sub.key] == null ||
                (Array.isArray(it[sub.key]) && !it[sub.key].length) ? null : (
                  <p key={sub.key}>
                    <span className="text-muted">{t(`itemFields.${sub.key}`)}: </span>
                    {Array.isArray(it[sub.key]) ? it[sub.key].join(", ") : it[sub.key]}
                  </p>
                ),
              )}
            </li>
          ))}
        </ul>
      );
    case "map":
      return (
        <dl className="grid gap-2">
          {Object.entries(value).map(([k, v]) => (
            <div key={k}>
              <dt className="text-muted">
                {t.has(`presetInputs.${k}`) ? t(`presetInputs.${k}`) : k}
              </dt>
              <dd className="whitespace-pre-line">{v}</dd>
            </div>
          ))}
        </dl>
      );
    default:
      return <p className="whitespace-pre-line">{String(value)}</p>;
  }
}

function Editor({ field, draft, setDraft }) {
  const t = useTranslations("Brief");
  switch (field.type) {
    case "longtext":
      return (
        <textarea
          className={input}
          rows={5}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
      );
    case "list":
    case "urls":
      return (
        <>
          <textarea
            className={input}
            rows={6}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <span className="text-muted text-xs">
            {t(field.type === "urls" ? "urlsHint" : "listHint")}
          </span>
        </>
      );
    case "enum":
      return (
        <select className={input} value={draft} onChange={(e) => setDraft(e.target.value)}>
          <option value="">{t("notSet")}</option>
          {field.options.map((o) => (
            <option key={o} value={o}>
              {t(`enums.${enumKey(field)}.${o}`)}
            </option>
          ))}
        </select>
      );
    case "number":
      return (
        <input
          className={input}
          type="number"
          min={field.min}
          max={field.max}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
      );
    case "items":
      return (
        <div className="grid gap-3">
          {draft.map((it, i) => (
            <fieldset
              key={i}
              className="grid gap-2 rounded-md border border-neutral-200 p-3 dark:border-neutral-800"
            >
              {field.item.map((sub) => (
                <label key={sub.key} className="grid gap-1 text-sm">
                  <span>{t(`itemFields.${sub.key}`)}</span>
                  {sub.type === "text" ? (
                    <input
                      className={input}
                      value={it[sub.key]}
                      onChange={(e) =>
                        setDraft(
                          draft.map((x, j) => (j === i ? { ...x, [sub.key]: e.target.value } : x)),
                        )
                      }
                    />
                  ) : (
                    <textarea
                      className={input}
                      rows={sub.type === "list" ? 3 : 4}
                      value={it[sub.key]}
                      onChange={(e) =>
                        setDraft(
                          draft.map((x, j) => (j === i ? { ...x, [sub.key]: e.target.value } : x)),
                        )
                      }
                    />
                  )}
                </label>
              ))}
              <button
                type="button"
                className={`${linkButton} justify-self-start text-red-700 dark:text-red-300`}
                onClick={() => setDraft(draft.filter((_, j) => j !== i))}
              >
                {t("removeItem")}
              </button>
            </fieldset>
          ))}
          <button
            type="button"
            className={`${linkButton} justify-self-start`}
            onClick={() =>
              setDraft([...draft, Object.fromEntries(field.item.map((s) => [s.key, ""]))])
            }
          >
            {t("addItem")}
          </button>
        </div>
      );
    case "map":
      return (
        <div className="grid gap-2">
          {Object.keys(draft).map((k) => (
            <label key={k} className="grid gap-1 text-sm">
              <span>{t.has(`presetInputs.${k}`) ? t(`presetInputs.${k}`) : k}</span>
              <textarea
                className={input}
                rows={6}
                value={draft[k]}
                onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
              />
            </label>
          ))}
        </div>
      );
    default:
      return (
        <input
          className={input}
          type={field.type === "url" ? "url" : "text"}
          maxLength={field.type === "country" || field.type === "lang" ? 2 : 500}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
      );
  }
}

const RESULT_KEYS = {
  saved: "saved",
  approved: "approved",
  regenerateQueued: "regenerateQueued",
  guidelinesSaved: "guidelines.saved",
};

export function Result({ state }) {
  const t = useTranslations("Brief");
  if (state?.error) {
    const key = t.has(`errors.${state.error}`) ? `errors.${state.error}` : "errors.generic";
    return <span className="text-sm text-red-600">{t(key)}</span>;
  }
  if (state?.message && RESULT_KEYS[state.message]) {
    return (
      <span className="text-sm text-green-700 dark:text-green-400">
        {t(RESULT_KEYS[state.message])}
      </span>
    );
  }
  return null;
}

const badgeTone = {
  site: "border-neutral-300 dark:border-neutral-700",
  customer: "border-green-500 text-green-800 dark:text-green-300",
  inferred: "border-amber-400 text-amber-800 dark:text-amber-200",
  missing: "border-red-400 text-red-700 dark:text-red-300",
};

export function BriefField({ siteId, field, obj, highlight, question, conflicts, busy }) {
  const t = useTranslations("Brief");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => toDraft(field, obj?.value));
  const [saveState, save, saving] = useActionState(async (prev, formData) => {
    const res = await saveFieldAction(prev, formData);
    if (res?.ok) setEditing(false);
    return res;
  }, null);
  const [regenState, regen, regenerating] = useActionState(startBriefAction, null);
  const source = obj?.source ?? "missing";

  return (
    <div
      id={`f-${field.path}`}
      className={`grid scroll-mt-20 gap-2 py-3 pr-1 ${highlight ? "border-l-4 border-amber-400 pl-3" : "pl-4"}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{t(`fields.${field.path}`)}</span>
        <span
          className={`rounded-full border px-2 py-0.5 text-xs ${badgeTone[source] ?? badgeTone.missing}`}
        >
          {t(`source.${source}`)}
          {source !== "missing" && source !== "customer" && obj?.confidence
            ? `, ${t(`confidence.${obj.confidence}`)}`
            : ""}
        </span>
      </div>
      {question ? <p className="text-sm text-amber-800 dark:text-amber-200">{question}</p> : null}
      {conflicts.map((c, i) => (
        <p key={i} className="text-sm text-amber-800 dark:text-amber-200">
          {t("conflict", { values: c.values.join(" / ") })}
          {c.note ? ` ${c.note}` : ""}
        </p>
      ))}

      {editing ? (
        <form action={save} className="grid gap-2">
          <input type="hidden" name="siteId" value={siteId} />
          <input type="hidden" name="path" value={field.path} />
          <input type="hidden" name="value" value={JSON.stringify(fromDraft(field, draft))} />
          <Editor field={field} draft={draft} setDraft={setDraft} />
          <div className="flex flex-wrap items-center gap-4">
            <button
              className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900"
              disabled={saving}
            >
              {t("save")}
            </button>
            <button
              type="button"
              className={linkButton}
              onClick={() => {
                setDraft(toDraft(field, obj?.value));
                setEditing(false);
              }}
            >
              {t("cancel")}
            </button>
            <Result state={saveState} />
          </div>
        </form>
      ) : (
        <>
          <div className="text-sm">
            <Display field={field} value={obj?.value} />
          </div>
          {obj?.evidence ? (
            <p className="text-muted text-xs break-all">
              {t("evidence", { evidence: obj.evidence })}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              className={linkButton}
              onClick={() => {
                setDraft(toDraft(field, obj?.value));
                setEditing(true);
              }}
            >
              {t("edit")}
            </button>
            <form
              action={regen}
              onSubmit={(e) => {
                if (source === "customer" && !window.confirm(t("regenerateConfirm")))
                  e.preventDefault();
              }}
            >
              <input type="hidden" name="siteId" value={siteId} />
              <input type="hidden" name="request" value={`field:${field.path}`} />
              <button className={linkButton} disabled={busy || regenerating}>
                {t("regenerate")}
              </button>
            </form>
            <Result state={saveState?.ok ? saveState : regenState} />
          </div>
        </>
      )}
    </div>
  );
}
