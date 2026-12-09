"use client";
// Review actions (docs/ux-plan.md 3.3): approve with no modal, then
// "Zaakceptowany (check) · Cofnij" for 10 seconds (D69) with where and when it
// goes live (J.1, F31), then the next article in
// the queue or "To wszystko na dziś". Later: "Wycofaj akceptację" until
// publishing starts. [TK] markers (D74): fill in or remove the sentence.
// "Poproś o zmiany" (D8): an inline panel with the request and the units
// left. An AI version after the customer's own edit (R10): apply or discard.
import { useActionState, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Check } from "lucide-react";
import { reviewAction, revisionAction, tkAction } from "@/app/app/sites/article-actions.js";
import { Button, Notice, ui } from "@/components/ui.js";

const UNDO_MS = 10_000;
const REQUEST_MAX = 2000;

function Hidden({ fields }) {
  return Object.entries(fields).map(([k, v]) => (
    <input key={k} type="hidden" name={k} value={v ?? ""} />
  ));
}

export function ApproveControls({
  siteId,
  articleId,
  versionId,
  status,
  block,
  nextHref,
  listHref,
  nextPublish,
  goesLive,
  bar = false,
}) {
  const t = useTranslations("Review");
  // The controls appear twice on desktop (header and after the article, F12).
  const blockId = useId();
  const router = useRouter();
  const [state, act, pending] = useActionState(reviewAction, null);
  // Set when the customer approved on this screen: the undo window runs.
  const [justApproved, setJustApproved] = useState(false);
  const [done, setDone] = useState(false);
  const lastAt = useRef(null);

  useEffect(() => {
    if (!state?.ok || state.at === lastAt.current) return;
    lastAt.current = state.at;
    setJustApproved(state.intent === "approve");
  }, [state]);

  useEffect(() => {
    if (!justApproved) return undefined;
    const timer = setTimeout(() => {
      setJustApproved(false);
      if (nextHref) router.push(nextHref);
      else setDone(true);
    }, UNDO_MS);
    return () => clearTimeout(timer);
  }, [justApproved, nextHref, router]);

  const fields = { siteId, articleId, versionId };
  const error = state && !state.ok ? t(`errors.${state.error}`) : null;

  if (justApproved && status === "approved") {
    return (
      <form
        action={act}
        className={`grid justify-items-end gap-1 ${bar ? "max-sm:order-first max-sm:col-span-2 max-sm:justify-items-center" : ""}`}
        aria-live="polite"
      >
        <Hidden fields={{ ...fields, intent: "withdraw" }} />
        <span className="flex items-center gap-2">
          <span className="text-ok flex items-center gap-1 text-sm font-semibold">
            {t("approved")}
            <Check size={15} strokeWidth={2.5} aria-hidden="true" />
          </span>
          <span className="text-muted" aria-hidden="true">
            ·
          </span>
          <button type="submit" className={ui.link} disabled={pending}>
            {t("undo")}
          </button>
        </span>
        {goesLive ? (
          <span className="text-muted max-w-96 text-right text-xs text-pretty">{goesLive}</span>
        ) : null}
      </form>
    );
  }
  if (status === "approved") {
    return (
      <div className="grid justify-items-end gap-1">
        <div className="flex flex-wrap items-center gap-2">
          {done ? (
            <span className="text-muted text-sm">
              {t("doneForToday")} {nextPublish ? t("nextPublish", { date: nextPublish }) : null}{" "}
              <Link href={listHref} className={ui.link}>
                {t("backToList")}
              </Link>
            </span>
          ) : null}
          <form action={act}>
            <Hidden fields={{ ...fields, intent: "withdraw" }} />
            <Button variant="secondary" loading={pending}>
              {t("withdraw")}
            </Button>
          </form>
        </div>
        {goesLive && !done ? (
          <p className="text-muted max-w-96 text-right text-xs text-pretty">{goesLive}</p>
        ) : null}
        {error ? <p className="text-bad text-xs">{error}</p> : null}
      </div>
    );
  }
  if (status !== "in_review") return null;
  // In the phone's decision bar (F30) Zatwierdź is first and full width.
  return (
    <div
      className={`grid justify-items-end gap-1 ${bar ? "max-sm:order-first max-sm:col-span-2 max-sm:justify-items-stretch" : ""}`}
    >
      <form action={act} className={bar ? "max-sm:grid" : undefined}>
        <Hidden fields={{ ...fields, intent: "approve" }} />
        <Button
          loading={pending}
          disabled={Boolean(block)}
          aria-describedby={blockId}
          className={bar ? "max-sm:h-11 max-sm:w-full" : undefined}
        >
          {t("approve")}
        </Button>
      </form>
      {block || error ? (
        <p
          id={blockId}
          className={`${error ? "text-bad" : "text-muted"} max-w-72 text-xs ${bar ? "max-sm:max-w-none" : ""}`}
        >
          {error ?? t(`blocked.${block}`)}
        </p>
      ) : null}
    </div>
  );
}

/** One [TK] marker: what to write, or remove the sentence around it. */
export function TkItem({ siteId, articleId, versionId, raw, note, hint, disabled }) {
  const t = useTranslations("Review");
  const [state, act, pending] = useActionState(tkAction, null);
  const show = () => {
    const el = [...document.querySelectorAll("mark.tk")].find((m) => m.dataset.tk === raw);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    el?.classList.add("tk-focus");
    setTimeout(() => el?.classList.remove("tk-focus"), 1600);
  };
  return (
    <li className="border-line grid gap-2 border-t pt-3 first:border-t-0 first:pt-0">
      <div className="grid gap-0.5">
        <p className="text-sm font-medium">{note || raw}</p>
        {hint ? <p className="text-muted text-xs">{hint}</p> : null}
        <button type="button" onClick={show} className={`${ui.link} justify-self-start text-xs`}>
          {t("rail.tkShow")}
        </button>
      </div>
      <form action={act} className="grid gap-2">
        <input type="hidden" name="siteId" value={siteId} />
        <input type="hidden" name="articleId" value={articleId} />
        <input type="hidden" name="versionId" value={versionId} />
        <input type="hidden" name="raw" value={raw} />
        <input
          name="value"
          className={ui.input}
          placeholder={t("rail.tkPlaceholder")}
          aria-label={note || raw}
          maxLength={300}
          disabled={disabled}
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            name="intent"
            value="fill"
            className={ui.small}
            disabled={pending || disabled}
          >
            {t("rail.tkFill")}
          </button>
          <button
            type="submit"
            name="intent"
            value="remove"
            className={`${ui.link} text-xs`}
            disabled={pending || disabled}
          >
            {t("rail.tkRemove")}
          </button>
        </div>
        {state && !state.ok ? (
          <Notice tone="error" className="text-xs">
            {t(`errors.${state.error}`)}
          </Notice>
        ) : null}
      </form>
    </li>
  );
}

/**
 * "Poproś o zmiany · N/M": opens a panel under the button with the request
 * field. `reason`: why it can't be used now (`quota`, `status`), or null.
 * `up`: the panel opens above the button (after the article, F12).
 */
export function RevisionRequest({
  siteId,
  articleId,
  versionId,
  left,
  allowed,
  reason,
  renewsOn,
  bar = false,
  up = false,
}) {
  const t = useTranslations("Review");
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [state, act, pending] = useActionState(revisionAction, null);
  const lastAt = useRef(null);
  useEffect(() => {
    if (!state?.ok || state.at === lastAt.current) return;
    lastAt.current = state.at;
    setOpen(false);
  }, [state]);
  const label = t("revise", { left, allowed });
  const why = reason === "quota" ? t("revision.noneLeft", { date: renewsOn }) : null;
  return (
    <div
      className={`relative grid justify-items-end gap-1 ${bar ? "max-sm:static max-sm:justify-items-stretch" : ""}`}
    >
      <button
        type="button"
        className={`${ui.secondary} ${bar ? "max-sm:w-full" : ""}`}
        disabled={Boolean(reason)}
        title={why ?? undefined}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        {label}
      </button>
      {why ? <p className="text-muted max-w-60 text-right text-xs">{why}</p> : null}
      {open ? (
        <form
          id={panelId}
          action={act}
          // In the phone's bottom bar the panel sits on the bar (the
          // wrapper is static there), as a sheet above all its buttons.
          className={`${ui.panel} absolute right-0 z-20 grid w-[min(28rem,calc(100vw-2rem))] gap-3 p-4 shadow-lg ${bar ? "max-sm:right-4 max-sm:bottom-full max-sm:mb-2 sm:top-full sm:mt-2" : up ? "bottom-full mb-2" : "top-full mt-2"}`}
        >
          <Hidden fields={{ siteId, articleId, versionId, intent: "request" }} />
          <label className="grid gap-1.5">
            <span className="text-sm font-semibold">{t("revision.label")}</span>
            <textarea
              name="text"
              rows={4}
              required
              minLength={3}
              maxLength={REQUEST_MAX}
              className={ui.input}
              placeholder={t("revision.placeholder")}
              autoFocus
            />
          </label>
          <p className="text-muted text-xs">{t("revision.left", { left, allowed })}</p>
          {state && !state.ok ? (
            <Notice tone="error" className="text-xs">
              {t(`errors.${state.error}`, { date: renewsOn })}
            </Notice>
          ) : null}
          <div className="flex justify-end gap-2">
            <button type="button" className={ui.ghost} onClick={() => setOpen(false)}>
              {t("revision.cancel")}
            </button>
            <Button loading={pending}>{t("revision.send")}</Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

/** Apply or discard the AI version that waits for the customer (R10). */
export function PendingVersionActions({ siteId, articleId, versionId }) {
  const t = useTranslations("Review");
  const [state, act, pending] = useActionState(revisionAction, null);
  const fields = { siteId, articleId, versionId };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <form action={act}>
        <Hidden fields={{ ...fields, intent: "apply" }} />
        <button type="submit" className={ui.small} disabled={pending}>
          {t("pending.apply")}
        </button>
      </form>
      <form action={act}>
        <Hidden fields={{ ...fields, intent: "discard" }} />
        <button type="submit" className={`${ui.link} text-xs`} disabled={pending}>
          {t("pending.discard")}
        </button>
      </form>
      {state && !state.ok ? (
        <span className="text-bad text-xs">{t(`errors.${state.error}`)}</span>
      ) : null}
    </div>
  );
}
