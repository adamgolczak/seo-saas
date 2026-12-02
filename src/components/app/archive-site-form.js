"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { archiveSiteAction } from "@/app/admin/actions.js";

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
        className="w-40 rounded border border-neutral-300 bg-transparent px-2 py-1 dark:border-neutral-700"
      />
      <button disabled={pending} className="text-red-700 underline dark:text-red-300">
        {t("archive")}
      </button>
      {state?.error ? <span className="text-red-600">{t(state.error)}</span> : null}
      {state?.ok ? <span className="text-green-700">{t("archived")}</span> : null}
    </form>
  );
}
