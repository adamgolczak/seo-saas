"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { indexCheckAction } from "@/app/app/sites/article-actions.js";
import { ui } from "@/components/ui.js";

/** "Sprawdź ponownie" / "Sprawdź teraz" for a live article's indexing check (D10). */
export function IndexCheckButton({ siteId, articleId, first = false }) {
  const t = useTranslations("Review");
  const [state, action, pending] = useActionState(indexCheckAction, null);
  return (
    <form action={action} className="grid justify-items-start gap-1">
      <input type="hidden" name="siteId" value={siteId} />
      <input type="hidden" name="articleId" value={articleId} />
      <button disabled={pending} className={ui.link}>
        {first ? t("indexing.check") : t("indexing.recheck")}
      </button>
      <p role="status" className="text-muted text-xs">
        {state?.outcome === "too_soon"
          ? t("indexing.tooSoon")
          : state?.error
            ? t(`errors.${state.error}`)
            : null}
      </p>
    </form>
  );
}
