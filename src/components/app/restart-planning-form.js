"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { restartPlanningAction } from "@/app/admin/actions.js";
import { ui } from "@/components/ui.js";

/**
 * Admin only: "Zacznij planowanie od nowa". Unwritten planner topics and
 * the keyword bank go to an archive; customer titles stay. Reason required.
 */
export function RestartPlanningForm({ siteId, url }) {
  const t = useTranslations("Admin");
  const [state, action, pending] = useActionState(restartPlanningAction, null);
  return (
    <form
      action={action}
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        if (!window.confirm(t("restartConfirm", { url }))) e.preventDefault();
      }}
    >
      <input type="hidden" name="siteId" value={siteId} />
      <input
        name="reason"
        required
        placeholder={t("resetReason")}
        aria-label={t("restartReason")}
        maxLength={500}
        className={`${ui.input} w-44`}
      />
      <button disabled={pending} className={ui.linkDanger}>
        {t("restart")}
      </button>
      {state?.error ? <span className="text-bad">{t(state.error)}</span> : null}
      {state?.ok ? <span className="text-ok">{t("restartDone", state.counts)}</span> : null}
    </form>
  );
}
