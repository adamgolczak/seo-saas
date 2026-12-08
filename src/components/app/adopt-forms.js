"use client";
// Artykuły → "Z WordPressa" (D158): "Edytuj" on a post written outside the
// app. The first click asks the plugin for the post; the button then waits
// for the answer and opens the editor by itself.
import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { adoptedArticleAction, adoptPostAction } from "@/app/app/sites/adopt-actions.js";
import { ui } from "@/components/ui.js";

/** How often and how long to ask whether the post has arrived. */
const POLL_MS = 3_000;
const POLL_FOR_MS = 5 * 60_000;

export function AdoptButton({ siteId, wpPostId, waiting = false, failed = null, title }) {
  const t = useTranslations("Articles.wordpress");
  const router = useRouter();
  const [state, action, pending] = useActionState(adoptPostAction, null);
  const [slow, setSlow] = useState(false);
  const polling = waiting || Boolean(state?.queued);

  useEffect(() => {
    if (!polling) return undefined;
    const started = Date.now();
    let stopped = false;
    const timer = setInterval(async () => {
      if (Date.now() - started > POLL_FOR_MS) {
        clearInterval(timer);
        setSlow(true);
        return;
      }
      const id = await adoptedArticleAction(siteId, wpPostId).catch(() => null);
      if (id && !stopped) {
        clearInterval(timer);
        router.push(`/app/sites/${siteId}/articles/${id}/edit`);
      }
    }, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [polling, siteId, wpPostId, router]);

  if (polling) {
    return (
      <span role="status" className="text-muted text-xs">
        {slow ? t("slow") : t("waiting")}
      </span>
    );
  }
  const error = state?.error ?? failed;
  return (
    <form action={action} className="grid justify-items-end gap-1">
      <input type="hidden" name="siteId" value={siteId} />
      <input type="hidden" name="wpPostId" value={wpPostId} />
      <button className={ui.small} disabled={pending} aria-label={t("editLabel", { title })}>
        {error ? t("retry") : t("edit")}
      </button>
      {error ? (
        <span role="alert" className="text-bad text-right text-xs">
          {t.has(`errors.${error}`) ? t(`errors.${error}`) : t("errors.generic")}
        </span>
      ) : null}
    </form>
  );
}
