"use client";
// "Artykuł z Twoich materiałów" (D78, D79): the material form, the topic
// pick, retry and discard.
import { useActionState, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import {
  createMaterialAction,
  discardMaterialAction,
  pickTopicAction,
  readFileAction,
  retryMaterialAction,
} from "@/app/app/sites/material-actions.js";
import { KdBadge, kdBand, Notice, Panel, Spinner, ui } from "@/components/ui.js";

function MaterialError({ state }) {
  const t = useTranslations("Material");
  if (!state?.error) return null;
  const key = t.has(`errors.${state.error}`) ? `errors.${state.error}` : "errors.generic";
  return (
    <span role="alert" className="text-bad text-sm">
      {t(key)}
    </span>
  );
}

// Two panels: the material (main column) and when/how plus the submit
// button (right sidebar from 1280px).
export function MaterialForm({ siteId, minDate, min, max, maxLinks, verses, church }) {
  const t = useTranslations("Material");
  const [state, action, pending] = useActionState(createMaterialAction, null);
  const [body, setBody] = useState("");
  const [links, setLinks] = useState([{ key: 0 }]);
  const [onlyMine, setOnlyMine] = useState(false);
  const [file, setFile] = useState(null);
  const [reading, startReading] = useTransition();

  function loadFile(e) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    const fd = new FormData();
    fd.set("siteId", siteId);
    fd.set("file", f);
    startReading(async () => {
      const out = await readFileAction(null, fd);
      if (out?.ok) setBody(out.text);
      setFile(out);
    });
  }

  return (
    <form action={action} className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <input type="hidden" name="siteId" value={siteId} />
      <Panel>
        <div className="grid gap-1.5 text-sm">
          <label htmlFor="material-text" className="font-medium">
            {t("form.text")}
          </label>
          <textarea
            id="material-text"
            name="text"
            className={ui.textarea}
            rows={18}
            minLength={min}
            maxLength={max}
            required
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-muted text-xs">
              {t("form.textHint", { min, max: max.toLocaleString("pl-PL") })}
            </span>
            <span className="text-muted text-xs tabular-nums">
              {t("form.count", {
                count: body.length.toLocaleString("pl-PL"),
                max: max.toLocaleString("pl-PL"),
              })}
            </span>
          </div>
          {verses ? <span className="text-muted text-xs">{t("form.versesHint")}</span> : null}
          <div className="flex flex-wrap items-center gap-3">
            <label className={`${ui.small} cursor-pointer`}>
              {t("form.file")}
              <input
                type="file"
                accept=".txt,.docx,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="sr-only"
                onChange={loadFile}
                disabled={reading}
              />
            </label>
            {reading ? (
              <span role="status" className="text-muted flex items-center gap-1.5 text-sm">
                <Spinner /> {t("form.fileLoading")}
              </span>
            ) : file?.ok ? (
              <span role="status" className="text-ok text-sm">
                {file.truncated
                  ? t("form.fileTruncated", { max: max.toLocaleString("pl-PL") })
                  : t("form.fileLoaded")}
              </span>
            ) : (
              <MaterialError state={file} />
            )}
          </div>
        </div>

        <label className="grid gap-1.5 text-sm">
          <span className="font-medium">{t("form.notes")}</span>
          <textarea name="notes" className={ui.textarea} rows={2} maxLength={2000} />
          <span className="text-muted text-xs">{t("form.notesHint")}</span>
        </label>

        <fieldset className="grid gap-2 text-sm">
          <legend className="font-medium">{t("form.links")}</legend>
          <p className="text-muted text-xs">{t("form.linksHint", { max: maxLinks })}</p>
          {links.map((l, i) => (
            <div key={l.key} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
              <input
                name="linkUrl"
                type="url"
                inputMode="url"
                className={ui.input}
                placeholder="https://"
                aria-label={t("form.linkUrl")}
              />
              <input
                name="linkDescription"
                className={ui.input}
                maxLength={150}
                placeholder={t(
                  church
                    ? "form.linkDescriptionPlaceholderChurch"
                    : "form.linkDescriptionPlaceholder",
                )}
                aria-label={t("form.linkDescription")}
              />
              {links.length > 1 ? (
                <button
                  type="button"
                  className={ui.linkDanger}
                  onClick={() => setLinks(links.filter((_, j) => j !== i))}
                >
                  {t("form.removeLink")}
                </button>
              ) : (
                <span />
              )}
            </div>
          ))}
          {links.length < maxLinks ? (
            <div>
              <button
                type="button"
                className={ui.link}
                onClick={() => setLinks([...links, { key: Date.now() }])}
              >
                {t("form.addLink")}
              </button>
            </div>
          ) : null}
        </fieldset>
      </Panel>

      <div className="grid gap-5">
        <Panel title={t("form.sideTitle")}>
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">{t("form.date")}</span>
            <input name="date" type="date" min={minDate} className={ui.input} />
            <span className="text-muted text-xs">{t("form.dateHint")}</span>
          </label>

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
            <MaterialError state={state} />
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

export function PickTopicForm({ siteId, materialId, suggestions, minDate, wantedDate }) {
  const t = useTranslations("Material");
  const tk = useTranslations("Keywords");
  const [state, action, pending] = useActionState(pickTopicAction, null);
  const [choice, setChoice] = useState(suggestions.length ? "" : "own");
  return (
    <form action={action} className="grid gap-4">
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
                <span className="text-[0.9375rem] font-semibold">{s.title}</span>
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
            <span className="text-[0.9375rem] font-semibold">{t("pick.own")}</span>
          </label>
          {choice === "own" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-sm">
                <span className="font-medium">{t("pick.ownTitle")}</span>
                <input name="title" className={ui.input} maxLength={200} minLength={3} required />
              </label>
              <label className="grid gap-1 text-sm">
                <span className="font-medium">{t("pick.ownKeyword")}</span>
                <input name="keyword" className={ui.input} maxLength={100} />
              </label>
            </div>
          ) : null}
        </div>
      </div>
      <label className="grid max-w-xs gap-1 text-sm">
        <span className="font-medium">{t("pick.date")}</span>
        <input
          name="date"
          type="date"
          min={minDate}
          defaultValue={wantedDate ?? undefined}
          className={ui.input}
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button className={ui.primary} disabled={pending || !choice}>
          {pending ? <Spinner /> : null}
          {t("pick.submit")}
        </button>
        <MaterialError state={state} />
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
