"use client";
// Ustawienia → "Adres strony i WordPressa" (D137).
import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { headlessCheckAction, publicUrlAction } from "@/app/app/sites/address-actions.js";
import { ui } from "@/components/ui.js";

export function PublicUrlForm({ siteId, url }) {
  const t = useTranslations("Settings.address");
  const [state, action, pending] = useActionState(publicUrlAction, null);
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="siteId" value={siteId} />
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("public")}</span>
        <input
          name="url"
          type="url"
          defaultValue={url}
          required
          className={ui.input}
          disabled={pending}
          aria-invalid={state?.error ? true : undefined}
        />
        <span className="text-muted text-xs">{t("publicHint")}</span>
      </label>
      <div className="flex flex-wrap items-center gap-3 pt-2">
        <button className={ui.secondary} disabled={pending}>
          {t("save")}
        </button>
        <div aria-live="polite">
          {state?.error ? (
            <span role="alert" className="text-bad text-sm">
              {t.has(`errors.${state.error}`) ? t(`errors.${state.error}`) : t("errors.generic")}
            </span>
          ) : state?.message ? (
            <span role="status" className="text-ok text-sm">
              {t(state.message)}
            </span>
          ) : null}
        </div>
      </div>
    </form>
  );
}

/** "Sprawdź teraz"; after queuing, the page refreshes for a minute to show the result. */
export function HeadlessCheckButton({ siteId }) {
  const t = useTranslations("Settings.address.check");
  const router = useRouter();
  const [state, action, pending] = useActionState(headlessCheckAction, null);
  useEffect(() => {
    if (state?.outcome !== "queued") return undefined;
    const timer = setInterval(() => router.refresh(), 5_000);
    const stop = setTimeout(() => clearInterval(timer), 60_000);
    return () => {
      clearInterval(timer);
      clearTimeout(stop);
    };
  }, [state, router]);
  return (
    <form action={action} className="grid justify-items-start gap-1.5">
      <input type="hidden" name="siteId" value={siteId} />
      {/* Starts a check: a button, not a text link (J.3). */}
      <button disabled={pending} className={ui.small}>
        {t("now")}
      </button>
      <p role="status" className="text-muted text-xs">
        {state?.outcome === "queued"
          ? t("queued")
          : state?.outcome === "too_soon"
            ? t("tooSoon")
            : null}
      </p>
    </form>
  );
}
