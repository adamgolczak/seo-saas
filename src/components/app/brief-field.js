"use client";
// One field of the brief review screen: value, where it came from, the
// model's question about it, an editor and "Zaproponuj ponownie".
import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { saveFieldAction, startBriefAction } from "@/app/app/sites/brief-actions.js";
import { Button, StatusDot, ui } from "@/components/ui.js";
import { ActionMenu } from "@/components/ui-client.js";

// Church preset inputs with fixed values (D103; brief/presets.js TRADITIONS).
const PRESET_CHOICES = {
  tradition: ["evangelical", "catholic", "orthodox", "lutheran_reformed", "unknown"],
  charismatic: ["true", "false"],
};
const presetValueLabel = (t, k, v) =>
  PRESET_CHOICES[k]?.includes(v) ? t(`presetChoices.${k}.${v}`) : v;

const input = ui.input;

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
              <a
                href={v}
                target="_blank"
                rel="noreferrer"
                className="text-accent-hover decoration-accent/40 hover:decoration-accent underline underline-offset-4"
              >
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
            <li key={i} className="border-line rounded-md border p-2">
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
              <dd className="whitespace-pre-line">{presetValueLabel(t, k, v)}</dd>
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
          className={ui.textarea}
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
            className={ui.textarea}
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
            <fieldset key={i} className="border-line grid gap-2 rounded-md border p-3">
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
                      className={ui.textarea}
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
                className={`${ui.ghost} justify-self-start`}
                onClick={() => setDraft(draft.filter((_, j) => j !== i))}
              >
                {t("removeItem")}
              </button>
            </fieldset>
          ))}
          {/* Adds a row: a state change, so a small outline button (J.3). */}
          <button
            type="button"
            className={`${ui.small} justify-self-start`}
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
              {PRESET_CHOICES[k] ? (
                <select
                  className={input}
                  value={draft[k]}
                  onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
                >
                  <option value="">{t("notSet")}</option>
                  {PRESET_CHOICES[k].map((o) => (
                    <option key={o} value={o}>
                      {t(`presetChoices.${k}.${o}`)}
                    </option>
                  ))}
                </select>
              ) : (
                <textarea
                  className={ui.textarea}
                  rows={6}
                  value={draft[k]}
                  onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
                />
              )}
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
    return <span className="text-bad text-sm">{t(key)}</span>;
  }
  if (state?.message && RESULT_KEYS[state.message]) {
    return <span className="text-ok text-sm">{t(RESULT_KEYS[state.message])}</span>;
  }
  return null;
}

const STATE_TONE = { check: "text-warn", empty: "text-muted", ok: "text-ok" };

/** Quiet line under the label: where the value came from (and how sure). */
function sourceLine(t, obj, status) {
  const source = obj?.source ?? "missing";
  if (status === "empty" || source === "missing") return null;
  const sure = source === "site" && obj?.confidence && obj.confidence !== "high";
  return sure
    ? `${t(`sourceText.${source}`)}, ${t(`confidence.${obj.confidence}`)}`
    : t(`sourceText.${source}`);
}

/**
 * One field of the company profile (D80): status dot and short state,
 * the source as quiet text, the AI's question inside the card, the value
 * and an editor in place. Two columns from 1280px (label | value).
 * `secondary`: shown in the lighter "Szczegóły" group under the main fields.
 */
export function BriefField({
  siteId,
  field,
  obj,
  status,
  question,
  conflicts,
  busy,
  secondary = false,
}) {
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
  const label = t(`fields.${field.path}`);
  const from = sourceLine(t, obj, status);
  // Finished (F17): nothing to answer or check, so no state line and no
  // source note, just the label, the value and "Edytuj".
  const done = status === "ok" && !question && !conflicts.length;

  return (
    <div
      id={`f-${field.path}`}
      // The "Szczegóły" group is indented 1rem: its label column is 1rem
      // narrower so every value starts on the same line.
      className={`target:bg-accent-soft/40 grid scroll-mt-20 gap-x-8 gap-y-2.5 py-4 ${
        secondary ? "xl:grid-cols-[15rem_minmax(0,1fr)]" : "xl:grid-cols-[16rem_minmax(0,1fr)]"
      }`}
    >
      <div className="grid content-start gap-0.5">
        <p className="flex items-center gap-2">
          <StatusDot status={status} />
          <span className={secondary ? "text-small font-medium" : "font-semibold"}>{label}</span>
        </p>
        {done ? null : (
          <p className="pl-4 text-xs">
            <span className={`font-medium ${STATE_TONE[status] ?? "text-muted"}`}>
              {t(`state.${status}`)}
            </span>
            {from ? <span className="text-muted"> · {from}</span> : null}
          </p>
        )}
      </div>

      <div className="grid min-w-0 content-start gap-2.5 max-xl:pl-4">
        {question ? (
          <p className="bg-warn-soft text-ink rounded-md px-3 py-2 text-sm">
            <span className="text-warn font-semibold">{t("questionLabel")} </span>
            {question}
          </p>
        ) : null}
        {conflicts.map((c, i) => (
          <p key={i} className="bg-warn-soft text-ink rounded-md px-3 py-2 text-sm">
            {t("conflict", { values: c.values.join(" / ") })}
            {c.note ? ` ${c.note}` : ""}
          </p>
        ))}

        {editing ? (
          <form action={save} className="grid gap-4">
            <input type="hidden" name="siteId" value={siteId} />
            <input type="hidden" name="path" value={field.path} />
            <input type="hidden" name="value" value={JSON.stringify(fromDraft(field, draft))} />
            <Editor field={field} draft={draft} setDraft={setDraft} />
            <div className="flex flex-wrap items-center gap-3 pt-2">
              {/* Typed forms keep one outline Zapisz; Anuluj is ghost (J.3). */}
              <Button variant="secondary" loading={saving}>
                {t("save")}
              </Button>
              <button
                type="button"
                className={ui.ghost}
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
          <div className="flex flex-wrap items-start gap-x-4 gap-y-2.5">
            <div className="grid min-w-0 flex-[1_1_20rem] gap-2.5">
              {status === "empty" ? null : (
                <div className="text-sm leading-relaxed">
                  <Display field={field} value={obj?.value} />
                </div>
              )}
              {obj?.evidence && !done ? (
                <p className="text-muted text-xs break-all">
                  {t("evidence", { evidence: obj.evidence })}
                </p>
              ) : null}
              <Result state={saveState?.ok ? saveState : regenState} />
            </div>
            {/* One outline action per field; proposing again replaces the
                value, so it waits in the "⋯" menu (F17). */}
            <div className="flex flex-none items-center gap-1">
              <button
                type="button"
                className={ui.small}
                onClick={() => {
                  setDraft(toDraft(field, obj?.value));
                  setEditing(true);
                }}
              >
                {t(status === "empty" ? "fill" : "edit")}
              </button>
              <ActionMenu label={t("fieldMenu", { field: label })}>
                <form
                  action={regen}
                  onSubmit={(e) => {
                    if (source === "customer" && !window.confirm(t("regenerateConfirm")))
                      e.preventDefault();
                  }}
                >
                  <input type="hidden" name="siteId" value={siteId} />
                  <input type="hidden" name="request" value={`field:${field.path}`} />
                  <button role="menuitem" className={ui.menuItem} disabled={busy || regenerating}>
                    {/* "ponownie" only when there is something to redo. */}
                    {t(status === "empty" ? "propose" : "regenerate")}
                  </button>
                </form>
              </ActionMenu>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
