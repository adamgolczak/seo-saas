"use client";
// "Twoje źródła" on the topic page (D18): up to 10 links or pasted texts the
// research step reads before writing, and "Tylko moje źródła".
import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { Link2, FileText, X } from "lucide-react";
import {
  sourceAddAction,
  sourceModeAction,
  sourceRemoveAction,
} from "@/app/app/sites/calendar-actions.js";
import { CalendarResult } from "@/components/app/calendar-forms.js";
import { ui } from "@/components/ui.js";

function RemoveButton({ siteId, itemId, source, name }) {
  const t = useTranslations("Topic");
  const [state, action, pending] = useActionState(sourceRemoveAction, null);
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="siteId" value={siteId} />
      <input type="hidden" name="itemId" value={itemId} />
      <input type="hidden" name="sourceId" value={source.id} />
      <button
        className="text-muted hover:text-bad inline-flex size-8 items-center justify-center rounded-md"
        disabled={pending}
        aria-label={t("sources.removeLabel", { name })}
        title={t("sources.remove")}
      >
        <X className="size-4" aria-hidden="true" />
      </button>
      {state?.error ? <CalendarResult state={state} /> : null}
    </form>
  );
}

function AddForm({ siteId, itemId, onDone }) {
  const t = useTranslations("Topic");
  const [kind, setKind] = useState("url");
  const [state, action, pending] = useActionState(async (prev, fd) => {
    const res = await sourceAddAction(prev, fd);
    if (res?.ok) onDone();
    return res;
  }, null);
  return (
    <form
      action={action}
      className="border-line bg-surface-subtle grid gap-3 rounded-md border p-3"
    >
      <input type="hidden" name="siteId" value={siteId} />
      <input type="hidden" name="itemId" value={itemId} />
      <fieldset className="flex flex-wrap gap-4 text-sm">
        <legend className="sr-only">{t("sources.add")}</legend>
        {["url", "text"].map((k) => (
          <label key={k} className="inline-flex items-center gap-2">
            <input
              type="radio"
              name="kind"
              value={k}
              checked={kind === k}
              onChange={() => setKind(k)}
              className={ui.checkbox}
            />
            {t(k === "url" ? "sources.kindUrl" : "sources.kindText")}
          </label>
        ))}
      </fieldset>
      {kind === "url" ? (
        <label className="grid gap-1 text-sm">
          <span className="font-medium">{t("sources.url")}</span>
          <input
            name="url"
            type="url"
            inputMode="url"
            required
            maxLength={2000}
            placeholder="https://"
            className={ui.input}
          />
          <span className="text-muted text-xs">{t("sources.urlHint")}</span>
        </label>
      ) : (
        <label className="grid gap-1 text-sm">
          <span className="font-medium">{t("sources.text")}</span>
          <textarea
            name="text"
            required
            minLength={50}
            maxLength={20000}
            rows={6}
            className={ui.textarea}
          />
          <span className="text-muted text-xs">{t("sources.textHint")}</span>
        </label>
      )}
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("sources.titleLabel")}</span>
        <input name="title" maxLength={200} className={ui.input} />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button className={ui.primary} disabled={pending}>
          {t("sources.save")}
        </button>
        <button type="button" className={ui.link} onClick={onDone}>
          {t("sources.cancel")}
        </button>
        <CalendarResult state={state} />
      </div>
    </form>
  );
}

function ModeForm({ siteId, itemId, sourceMode, hasSources }) {
  const t = useTranslations("Topic");
  const [state, action, pending] = useActionState(sourceModeAction, null);
  return (
    <form action={action} className="grid gap-2">
      <input type="hidden" name="siteId" value={siteId} />
      <input type="hidden" name="itemId" value={itemId} />
      <fieldset className="grid gap-1.5 text-sm" disabled={pending}>
        <legend className={`${ui.label} mb-1`}>{t("sources.modeLabel")}</legend>
        {["mixed", "only_mine"].map((m) => (
          <label key={m} className="inline-flex items-center gap-2">
            <input
              type="radio"
              name="sourceMode"
              value={m}
              defaultChecked={sourceMode === m}
              disabled={m === "only_mine" && !hasSources}
              onChange={(e) => e.currentTarget.form.requestSubmit()}
              className={ui.checkbox}
            />
            {t(`sources.${m}`)}
          </label>
        ))}
      </fieldset>
      <p className="text-muted text-xs">{t("sources.onlyMineHint")}</p>
      <CalendarResult state={state} />
    </form>
  );
}

export function TopicSources({ siteId, itemId, sources, sourceMode, editable, max }) {
  const t = useTranslations("Topic");
  const [adding, setAdding] = useState(false);
  const nameOf = (s) => s.title || (s.kind === "url" ? s.url : t("sources.pasted"));
  return (
    <div className="border-line grid gap-3 border-t pt-3">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-[0.8125rem] font-semibold">{t("sources.title")}</h3>
        <span className="text-muted text-xs tabular-nums">
          {t("sources.count", { count: sources.length, max })}
        </span>
      </div>
      {sources.length ? (
        <ul className="grid gap-1.5">
          {sources.map((s) => (
            <li key={s.id} className="flex items-start gap-2 text-sm">
              {s.kind === "url" ? (
                <Link2 className="text-muted mt-0.5 size-4 shrink-0" aria-hidden="true" />
              ) : (
                <FileText className="text-muted mt-0.5 size-4 shrink-0" aria-hidden="true" />
              )}
              <span className="min-w-0 flex-1">
                {s.kind === "url" ? (
                  <a
                    href={s.url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="block truncate underline-offset-2 hover:underline"
                  >
                    {nameOf(s)}
                  </a>
                ) : (
                  <span className="block truncate">{nameOf(s)}</span>
                )}
                {s.kind === "text" ? (
                  <span className="text-muted text-xs">
                    {t("sources.chars", { count: s.text?.length ?? 0 })}
                  </span>
                ) : s.title ? (
                  <span className="text-muted block truncate text-xs">{s.url}</span>
                ) : null}
              </span>
              {editable ? (
                <RemoveButton siteId={siteId} itemId={itemId} source={s} name={nameOf(s)} />
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted text-sm">{t("sources.empty")}</p>
      )}
      {editable && adding ? (
        <AddForm siteId={siteId} itemId={itemId} onDone={() => setAdding(false)} />
      ) : null}
      {editable && !adding && sources.length < max ? (
        <button
          type="button"
          className={`${ui.small} justify-self-start`}
          onClick={() => setAdding(true)}
        >
          {t("sources.add")}
        </button>
      ) : null}
      {editable ? (
        <ModeForm
          key={`${sourceMode}-${sources.length > 0}`}
          siteId={siteId}
          itemId={itemId}
          sourceMode={sourceMode}
          hasSources={sources.length > 0}
        />
      ) : sources.length ? (
        <p className="text-muted text-xs">{t(`sources.${sourceMode}`)}</p>
      ) : null}
    </div>
  );
}
