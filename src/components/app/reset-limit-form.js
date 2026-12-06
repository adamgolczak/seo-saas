"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { resetLimitAction } from "@/app/admin/actions.js";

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
        className="w-40 rounded border border-neutral-300 bg-transparent px-2 py-1 dark:border-neutral-700"
      />
      <button disabled={pending} className="underline">
        {t("resetLimit")}
      </button>
      {state?.error ? <span className="text-red-600">{t(state.error)}</span> : null}
      {state?.ok ? <span className="text-green-700">{t("resetDone")}</span> : null}
    </form>
  );
}
