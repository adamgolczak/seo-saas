"use client";
// Review links (D108, D124), the account's forms: "Wyślij do autora" (the
// credited author, or anyone named in "Każdy" mode), copy the new link,
// stop a link, handle a comment, the site's mode (Ustawienia) and the
// author's e-mail and "Może akceptować" (Autorzy). Messages under
// `ReviewLinks`.
import { useActionState, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  authorReviewAction,
  reviewCommentAction,
  reviewLinkModeAction,
  revokeReviewLinkAction,
  sendReviewLinkAction,
} from "@/app/app/sites/review-link-actions.js";
import { Button, Notice, ui } from "@/components/ui.js";

const errorKey = (t, code) => (t.has(`errors.${code}`) ? `errors.${code}` : "errors.generic");

function Hidden({ fields }) {
  return Object.entries(fields).map(([k, v]) => (
    <input key={k} type="hidden" name={k} value={v ?? ""} />
  ));
}

/** The new link, once: select-all field and "Kopiuj". */
function CopyLink({ url }) {
  const t = useTranslations("ReviewLinks");
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-wrap gap-2">
      <input
        readOnly
        value={url}
        aria-label={t("send.linkLabel")}
        onFocus={(e) => e.target.select()}
        className={`${ui.input} min-w-0 flex-1 text-xs`}
      />
      <button
        type="button"
        className={ui.small}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            setCopied(true);
          } catch {
            setCopied(false);
          }
        }}
      >
        {copied ? t("send.copied") : t("send.copy")}
      </button>
    </div>
  );
}

/**
 * "Wyślij do autora". `mode`: authors | anyone. `author`: the credited
 * author { id, name, email, canApprove } or null.
 */
export function SendReviewLinkForm({ siteId, articleId, mode, author }) {
  const t = useTranslations("ReviewLinks");
  const [state, action, pending] = useActionState(sendReviewLinkAction, null);
  const [open, setOpen] = useState(false);
  const [recipient, setRecipient] = useState(author ? "author" : "other");
  // Controlled fields: a form action resets the form (React 19).
  const [authorEmail, setAuthorEmail] = useState(author?.email ?? "");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [canApprove, setCanApprove] = useState(false);
  const lastAt = useRef(null);
  useEffect(() => {
    if (!state?.ok || state.at === lastAt.current) return;
    lastAt.current = state.at;
    setName("");
    setEmail("");
    setCanApprove(false);
  }, [state]);

  const result = state?.ok ? (
    <div className="grid gap-2" aria-live="polite">
      <Notice tone="ok">{state.emailed ? t("send.emailed") : t("send.copyNow")}</Notice>
      <CopyLink url={state.url} />
      <p className="text-muted text-xs">{t("send.once")}</p>
    </div>
  ) : null;

  if (mode === "authors" && !author) {
    return <p className="text-muted text-sm">{t("send.noAuthor")}</p>;
  }
  if (!open) {
    return (
      <div className="grid gap-3">
        {result}
        <button
          type="button"
          className={`${ui.secondary} justify-self-start`}
          onClick={() => setOpen(true)}
        >
          {mode === "anyone" ? t("send.openAnyone") : t("send.open")}
        </button>
      </div>
    );
  }

  const toAuthor = recipient === "author";
  const typedEmail = toAuthor ? authorEmail : email;
  return (
    <form action={action} className="grid gap-3">
      <Hidden fields={{ siteId, articleId, recipient, authorId: author?.id ?? "" }} />
      {mode === "anyone" && author ? (
        <fieldset className="grid gap-1.5" disabled={pending}>
          <legend className={`${ui.label} mb-1`}>{t("send.who")}</legend>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              checked={toAuthor}
              onChange={() => setRecipient("author")}
              className={ui.checkbox}
            />
            {t("send.toAuthor", { name: author.name })}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              checked={!toAuthor}
              onChange={() => setRecipient("other")}
              className={ui.checkbox}
            />
            {t("send.toOther")}
          </label>
        </fieldset>
      ) : null}

      {toAuthor ? (
        <>
          <p className="text-sm">{t("send.authorIs", { name: author.name })}</p>
          <label className="grid gap-1 text-sm">
            <span className="font-medium">{t("send.email")}</span>
            <input
              name="email"
              type="email"
              autoComplete="off"
              value={authorEmail}
              onChange={(e) => setAuthorEmail(e.target.value)}
              className={ui.input}
              disabled={pending}
              aria-invalid={state?.error === "bad_email" || undefined}
            />
            <span className="text-muted text-xs">{t("send.authorEmailHint")}</span>
          </label>
          <p className="text-muted text-xs">
            {author.canApprove ? t("send.authorCanApprove") : t("send.authorCannotApprove")}
          </p>
        </>
      ) : (
        <>
          <label className="grid gap-1 text-sm">
            <span className="font-medium">{t("send.name")}</span>
            <input
              name="name"
              required
              maxLength={120}
              autoComplete="off"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={ui.input}
              disabled={pending}
              aria-invalid={state?.error === "no_name" || undefined}
            />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium">{t("send.email")}</span>
            <input
              name="email"
              type="email"
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={ui.input}
              disabled={pending}
              aria-invalid={state?.error === "bad_email" || undefined}
            />
            <span className="text-muted text-xs">{t("send.emailHint")}</span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              name="canApprove"
              checked={canApprove}
              onChange={(e) => setCanApprove(e.target.checked)}
              className={`${ui.checkbox} mt-0.5`}
              disabled={pending}
            />
            <span>
              {t("canApprove")}
              <span className="text-muted block text-xs">{t("canApproveHint")}</span>
            </span>
          </label>
        </>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={pending}>
          {typedEmail.trim() ? t("send.submitEmail") : t("send.submitCopy")}
        </Button>
        <button type="button" className={ui.link} onClick={() => setOpen(false)} disabled={pending}>
          {t("send.cancel")}
        </button>
      </div>
      <p className="text-muted text-xs">{t("send.hint")}</p>
      {state?.error ? <Notice tone="error">{t(errorKey(t, state.error))}</Notice> : null}
      {result}
    </form>
  );
}

/** "Zatrzymaj link". */
export function RevokeLinkButton({ siteId, linkId, name }) {
  const t = useTranslations("ReviewLinks");
  const [state, action, pending] = useActionState(revokeReviewLinkAction, null);
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!window.confirm(t("links.revokeConfirm", { name }))) e.preventDefault();
      }}
      className="flex items-center gap-2"
    >
      <Hidden fields={{ siteId, linkId }} />
      <button className={`${ui.linkDanger} text-xs`} disabled={pending}>
        {t("links.revoke")}
      </button>
      {state?.error ? (
        <span className="text-bad text-xs">{t(errorKey(t, state.error))}</span>
      ) : null}
    </form>
  );
}

/** A comment waiting: "Poproś o poprawkę" (one revision) or "Załatwione". */
export function CommentActions({ siteId, commentId, versionId, canRevise }) {
  const t = useTranslations("ReviewLinks");
  const [state, action, pending] = useActionState(reviewCommentAction, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <Hidden fields={{ siteId, commentId, versionId }} />
      {canRevise ? (
        <button name="intent" value="revision" className={`${ui.link} text-xs`} disabled={pending}>
          {t("comments.toRevision")}
        </button>
      ) : null}
      <button name="intent" value="done" className={`${ui.link} text-xs`} disabled={pending}>
        {t("comments.done")}
      </button>
      {state?.error ? (
        <span className="text-bad text-xs">{t(errorKey(t, state.error), { date: "" })}</span>
      ) : null}
    </form>
  );
}

/** Ustawienia: who may get a review link. */
export function ReviewLinkModeForm({ siteId, mode }) {
  const t = useTranslations("ReviewLinks");
  const [state, action, pending] = useActionState(reviewLinkModeAction, null);
  const [value, setValue] = useState(mode);
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="siteId" value={siteId} />
      <fieldset className="grid gap-2.5" disabled={pending}>
        <legend className={`${ui.label} mb-1`}>{t("mode.legend")}</legend>
        {["authors", "anyone"].map((m) => (
          <div key={m} className="grid gap-0.5">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="mode"
                value={m}
                checked={value === m}
                onChange={() => setValue(m)}
                className={ui.checkbox}
              />
              {t(`mode.${m}`)}
            </label>
            <p className="text-muted pl-6 text-xs">{t(`mode.${m}Hint`)}</p>
          </div>
        ))}
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <button className={ui.primary} disabled={pending}>
          {t("save")}
        </button>
        <div aria-live="polite">
          {state?.ok ? <span className="text-ok text-sm">{t("saved")}</span> : null}
          {state?.error ? (
            <span className="text-bad text-sm">{t(errorKey(t, state.error))}</span>
          ) : null}
        </div>
      </div>
    </form>
  );
}

/** Autorzy: the author's e-mail for links and "Może akceptować". */
export function AuthorReviewForm({ siteId, author }) {
  const t = useTranslations("ReviewLinks");
  const [state, action, pending] = useActionState(authorReviewAction, null);
  const [email, setEmail] = useState(author.reviewEmail ?? "");
  const [canApprove, setCanApprove] = useState(Boolean(author.reviewCanApprove));
  const [consent, setConsent] = useState(Boolean(author.consentRequired));
  return (
    <form action={action} className="border-line grid gap-3 border-t pt-3">
      <Hidden fields={{ siteId, authorId: author.id }} />
      <p className={ui.label}>{t("author.title")}</p>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("author.email")}</span>
        <input
          name="reviewEmail"
          type="email"
          autoComplete="off"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={`${ui.input} max-w-96`}
          disabled={pending}
          aria-invalid={state?.error === "bad_email" || undefined}
        />
        <span className="text-muted text-xs">{t("author.emailHint")}</span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          name="reviewCanApprove"
          checked={canApprove || consent}
          onChange={(e) => setCanApprove(e.target.checked)}
          className={`${ui.checkbox} mt-0.5`}
          disabled={pending || consent}
        />
        <span>
          {t("canApprove")}
          <span className="text-muted block text-xs">{t("canApproveHint")}</span>
        </span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          name="consentRequired"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
          className={`${ui.checkbox} mt-0.5`}
          disabled={pending}
          aria-invalid={state?.error === "consent_needs_email" || undefined}
        />
        <span>
          {t("consent")}
          <span className="text-muted block text-xs">{t("consentHint")}</span>
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button className={ui.secondary} disabled={pending}>
          {t("author.save")}
        </button>
        <div aria-live="polite">
          {state?.ok ? <span className="text-ok text-sm">{t("saved")}</span> : null}
          {state?.error ? (
            <span className="text-bad text-sm">{t(errorKey(t, state.error))}</span>
          ) : null}
        </div>
      </div>
    </form>
  );
}
