"use client";
// Admin only: rank tracking on/off for every site (D165, D167). An on/off
// switch (role="switch"), not a button: it shows the state and flips it.
// Asks to confirm, because switching on spends DataForSEO credit.
import { useActionState, useOptimistic, useRef, useTransition } from "react";
import { useTranslations } from "next-intl";
import { setRankTrackingAction } from "@/app/admin/actions.js";

export function RankTrackingForm({ enabled }) {
  const t = useTranslations("Admin");
  const [, action] = useActionState(setRankTrackingAction, null);
  const [shown, setShown] = useOptimistic(enabled);
  const [pending, start] = useTransition();
  const form = useRef(null);

  const flip = () => {
    if (!window.confirm(shown ? t("rankOffConfirm") : t("rankOnConfirm"))) return;
    const data = new FormData(form.current);
    data.set("enabled", shown ? "0" : "1");
    start(async () => {
      setShown(!shown);
      await action(data);
    });
  };

  return (
    <form ref={form} className="flex items-center gap-3">
      <span aria-hidden="true" className="text-small text-ink font-medium">
        {shown ? t("rankOn") : t("rankOff")}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={shown}
        aria-label={t("rankTitle")}
        disabled={pending}
        onClick={flip}
        className={`focus-visible:outline-accent relative inline-flex h-7 w-12 flex-none cursor-pointer items-center rounded-full transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-wait disabled:opacity-70 ${
          shown ? "bg-accent" : "bg-line-strong"
        }`}
      >
        <span
          aria-hidden="true"
          className={`bg-surface inline-block size-6 rounded-full shadow-sm transition-transform duration-200 ${
            shown ? "translate-x-[22px]" : "translate-x-0.5"
          }`}
        />
      </button>
    </form>
  );
}
