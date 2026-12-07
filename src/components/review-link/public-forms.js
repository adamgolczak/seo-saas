"use client";
// Review link page (D108): the recipient's comment form and "Akceptuję".
// Messages under `ReviewLink`.
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { reviewLinkApproveAction, reviewLinkCommentAction } from "@/app/opinia/actions.js";
import { Button, Notice, ui } from "@/components/ui.js";

const MAX = 2000;
const errorKey = (t, code) => (t.has(`errors.${code}`) ? `errors.${code}` : "errors.generic");

export function CommentForm({ token, versionId }) {
  const t = useTranslations("ReviewLink");
  const [state, action, pending] = useActionState(reviewLinkCommentAction, null);
  // React 19 resets a form after its action: a failed send brings the text
  // back through defaultValue (a new key remounts the field).
  return (
    <form action={action} className="grid gap-2">
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="versionId" value={versionId} />
      <label className="grid gap-1.5">
        <span className="text-[0.8125rem] font-semibold">{t("comment.label")}</span>
        <textarea
          key={state?.at ?? `${state?.error ?? "new"}:${state?.body?.length ?? 0}`}
          name="body"
          rows={5}
          maxLength={MAX}
          required
          defaultValue={state && !state.ok ? (state.body ?? "") : ""}
          placeholder={t("comment.placeholder")}
          className={ui.textarea}
          disabled={pending}
          aria-invalid={state?.error === "empty" || state?.error === "too_long" || undefined}
        />
        <span className="text-muted text-xs">{t("comment.max")}</span>
      </label>
      <Button type="submit" variant="secondary" loading={pending} className="justify-self-start">
        {t("comment.submit")}
      </Button>
      <div aria-live="polite">
        {state?.ok ? <Notice tone="ok">{t("comment.sent")}</Notice> : null}
        {state?.error ? <Notice tone="error">{t(errorKey(t, state.error))}</Notice> : null}
      </div>
    </form>
  );
}

export function ApproveForm({ token, versionId }) {
  const t = useTranslations("ReviewLink");
  const [state, action, pending] = useActionState(reviewLinkApproveAction, null);
  return (
    <form action={action} className="grid gap-2">
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="versionId" value={versionId} />
      <Button type="submit" loading={pending} className="justify-self-start">
        {t("approve.button")}
      </Button>
      <div aria-live="polite">
        {state?.error ? <Notice tone="error">{t(errorKey(t, state.error))}</Notice> : null}
      </div>
    </form>
  );
}
