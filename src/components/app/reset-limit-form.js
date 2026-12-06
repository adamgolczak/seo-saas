"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { resetLimitAction } from "@/app/admin/actions.js";
import { ui } from "@/components/ui.js";

/** Admin only (D58): reset a site's planning caps, with a reason for the log. */
export function ResetLimitForm({ siteId }) {
  const t = useTranslations("Admin");
  const [state, action, pending] = useActionState(resetLimitAction, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="siteId" value={siteId} />
      <input
        name="reason"
        required
        placeholder={t("resetReason")}
        aria-label={t("resetReason")}
        maxLength={500}
        className={`${ui.input} w-44`}
      />
      <button disabled={pending} className={ui.link}>
        {t("resetLimit")}
      </button>
      {state?.error ? <span className="text-bad">{t(state.error)}</span> : null}
      {state?.ok ? <span className="text-ok">{t("resetDone")}</span> : null}
    </form>
  );
}
