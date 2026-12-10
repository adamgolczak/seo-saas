"use client";
// Połączenia → Google (D170): the property choice, "Sprawdź ponownie" and
// "Odłącz". Connecting is a plain link to /api/google/connect.
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import {
  chooseGooglePropertyAction,
  disconnectGoogleAction,
  retryGoogleVerificationAction,
} from "@/app/app/sites/google-actions.js";
import { Button, ui } from "@/components/ui.js";

function Result({ state }) {
  const t = useTranslations("Google");
  // role="alert": a failure is read out, not only shown (T9).
  if (state?.error)
    return (
      <span className="text-bad text-sm" role="alert">
        {t(`errors.${state.error}`)}
      </span>
    );
  if (state?.message)
    return (
      <span className="text-ok text-sm" role="status">
        {t(`messages.${state.message}`)}
      </span>
    );
  return null;
}

export function PropertyChoice({ siteId, current, options }) {
  const t = useTranslations("Google");
  const [state, action, pending] = useActionState(chooseGooglePropertyAction, null);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="siteId" value={siteId} />
      <label className="grid gap-1.5">
        <span className="text-sm font-medium">{t("property.choose")}</span>
        <select name="property" defaultValue={current} className={ui.select}>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <Button variant="small" loading={pending}>
        {t("property.save")}
      </Button>
      <Result state={state} />
    </form>
  );
}

export function RetryVerificationButton({ siteId, primary = false }) {
  const t = useTranslations("Google");
  const [state, action, pending] = useActionState(retryGoogleVerificationAction, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="siteId" value={siteId} />
      <Button variant={primary ? "smallPrimary" : "small"} loading={pending}>
        {t("verify.retry")}
      </Button>
      <Result state={state} />
    </form>
  );
}

export function GoogleDisconnectButton({ siteId }) {
  const t = useTranslations("Google");
  const [state, action, pending] = useActionState(disconnectGoogleAction, null);
  return (
    <form
      action={action}
      className="flex items-center gap-3"
      onSubmit={(e) => {
        if (!window.confirm(t("disconnectConfirm"))) e.preventDefault();
      }}
    >
      <input type="hidden" name="siteId" value={siteId} />
      <Button variant="smallDanger" loading={pending}>
        {t("disconnect")}
      </Button>
      <Result state={state} />
    </form>
  );
}
