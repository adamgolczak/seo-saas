"use client";
// Review actions (docs/ux-plan.md 3.3): approve with no modal, then
// "Zaakceptowany ✓ · Cofnij" for 10 seconds (D69), then the next article in
// the queue or "To wszystko na dziś". Later: "Wycofaj akceptację" until
// publishing starts. [TK] markers (D74): fill in or remove the sentence.
import { useActionState, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { reviewAction, tkAction } from "@/app/app/sites/article-actions.js";
import { Button, Notice, ui } from "@/components/ui.js";

const UNDO_MS = 10_000;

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
}) {
  const t = useTranslations("Review");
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
      <form action={act} className="flex items-center gap-2" aria-live="polite">
        <Hidden fields={{ ...fields, intent: "withdraw" }} />
        <span className="text-ok text-sm font-semibold">{t("approved")}</span>
        <span className="text-muted" aria-hidden="true">
          ·
        </span>
        <button type="submit" className={ui.link} disabled={pending}>
          {t("undo")}
        </button>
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
        {error ? <p className="text-bad text-xs">{error}</p> : null}
      </div>
    );
  }
  if (status !== "in_review") return null;
  return (
    <div className="grid justify-items-end gap-1">
      <form action={act}>
        <Hidden fields={{ ...fields, intent: "approve" }} />
        <Button loading={pending} disabled={Boolean(block)} aria-describedby="approve-block">
          {t("approve")}
        </Button>
      </form>
      {block || error ? (
        <p id="approve-block" className={`${error ? "text-bad" : "text-muted"} max-w-72 text-xs`}>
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
          <Notice tone="bad" className="text-xs">
            {t(`errors.${state.error}`)}
          </Notice>
        ) : null}
      </form>
    </li>
  );
}
