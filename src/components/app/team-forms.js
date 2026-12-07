"use client";
// "Zespół" on Moje konto (D108): invite by e-mail, send an invitation
// again or cancel it, remove a member, and "Dołącz do zespołu" on the
// invitation page. Messages under `Team`.
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import {
  acceptInvitationAction,
  cancelInvitationAction,
  inviteAction,
  removeMemberAction,
  resendInvitationAction,
} from "@/app/app/team-actions.js";
import { Button, Notice, ui } from "@/components/ui.js";

const errorKey = (t, code) => (t.has(`errors.${code}`) ? `errors.${code}` : "errors.generic");

export function InviteForm() {
  const t = useTranslations("Team");
  const [state, action, pending] = useActionState(inviteAction, null);
  // A form action resets the field after each send (React 19).
  return (
    <form action={action} className="grid gap-2">
      <label className="grid gap-1.5">
        <span className="text-[0.8125rem] font-semibold">{t("invite.label")}</span>
        <div className="flex flex-wrap gap-2">
          <input
            name="email"
            type="email"
            required
            autoComplete="off"
            placeholder={t("invite.placeholder")}
            className={`${ui.input} max-w-80 flex-1`}
            disabled={pending}
            aria-invalid={state?.error === "bad_email" || undefined}
          />
          <Button type="submit" loading={pending}>
            {t("invite.submit")}
          </Button>
        </div>
      </label>
      <p className="text-muted text-xs">{t("invite.hint")}</p>
      {state?.ok ? (
        <Notice tone="ok">{t(`done.${state.message}`, { email: state.email ?? "" })}</Notice>
      ) : null}
      {state?.error ? <Notice tone="error">{t(errorKey(t, state.error))}</Notice> : null}
    </form>
  );
}

/** "Wyślij ponownie" and "Anuluj" for one invitation still waiting. */
export function InvitationActions({ invitationId, email }) {
  const t = useTranslations("Team");
  const [resent, resend, resending] = useActionState(resendInvitationAction, null);
  const [cancelled, cancel, cancelling] = useActionState(cancelInvitationAction, null);
  const error = resent?.error ?? cancelled?.error;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <form action={resend}>
        <input type="hidden" name="invitationId" value={invitationId} />
        <button className={ui.link} disabled={resending || cancelling}>
          {t("invitations.resend")}
        </button>
      </form>
      <form
        action={cancel}
        onSubmit={(e) => {
          if (!window.confirm(t("invitations.cancelConfirm", { email }))) e.preventDefault();
        }}
      >
        <input type="hidden" name="invitationId" value={invitationId} />
        <button className={ui.linkDanger} disabled={resending || cancelling}>
          {t("invitations.cancel")}
        </button>
      </form>
      {resent?.ok ? <span className="text-ok text-xs">{t("done.resent", { email })}</span> : null}
      {error ? <span className="text-bad text-xs">{t(errorKey(t, error))}</span> : null}
    </div>
  );
}

export function RemoveMemberForm({ userId, name }) {
  const t = useTranslations("Team");
  const [state, action, pending] = useActionState(removeMemberAction, null);
  return (
    <form
      action={action}
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        if (!window.confirm(t("members.removeConfirm", { name }))) e.preventDefault();
      }}
    >
      <input type="hidden" name="userId" value={userId} />
      <button className={ui.linkDanger} disabled={pending}>
        {t("members.remove")}
      </button>
      {state?.error ? (
        <span className="text-bad text-xs">{t(errorKey(t, state.error))}</span>
      ) : null}
    </form>
  );
}

export function AcceptInvitationForm({ token }) {
  const t = useTranslations("Team");
  const [state, action, pending] = useActionState(acceptInvitationAction, null);
  return (
    <form action={action} className="grid gap-3">
      <input type="hidden" name="token" value={token} />
      {state?.error ? <Notice tone="error">{t(errorKey(t, state.error))}</Notice> : null}
      <Button type="submit" loading={pending}>
        {t("join.submit")}
      </Button>
    </form>
  );
}
