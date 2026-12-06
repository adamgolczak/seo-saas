"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { archiveSiteAction } from "@/app/admin/actions.js";
import { ui } from "@/components/ui.js";

/** Admin only (D43): archive a site to free its URL for another account. */
export function ArchiveSiteForm({ siteId, url }) {
  const t = useTranslations("Admin");
  const [state, action, pending] = useActionState(archiveSiteAction, null);
  return (
    <form
      action={action}
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        if (!window.confirm(t("archiveConfirm", { url }))) e.preventDefault();
      }}
    >
      <input type="hidden" name="siteId" value={siteId} />
      <input
        name="reason"
        placeholder={t("archiveReason")}
        aria-label={t("archiveReason")}
        maxLength={500}
        className={`${ui.input} w-44`}
      />
      <button disabled={pending} className={ui.linkDanger}>
        {t("archive")}
      </button>
      {state?.error ? <span className="text-bad">{t(state.error)}</span> : null}
      {state?.ok ? <span className="text-ok">{t("archived")}</span> : null}
    </form>
  );
}
