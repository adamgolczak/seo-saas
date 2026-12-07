"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { resolveIncidentAction } from "@/app/admin/actions.js";
import { ui } from "@/components/ui.js";

/** Admin only: close one open incident. */
export function ResolveIncidentForm({ incidentId }) {
  const t = useTranslations("Admin");
  const [state, action, pending] = useActionState(resolveIncidentAction, null);
  if (state?.ok) return <span className="text-ok">{t("incidentResolved")}</span>;
  return (
    <form
      action={action}
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        if (!window.confirm(t("incidentResolveConfirm"))) e.preventDefault();
      }}
    >
      <input type="hidden" name="incidentId" value={incidentId} />
      <button disabled={pending} className={ui.link}>
        {t("incidentResolve")}
      </button>
      {state?.error ? <span className="text-bad">{t(state.error)}</span> : null}
    </form>
  );
}
