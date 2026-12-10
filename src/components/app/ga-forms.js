"use client";
// Połączenia → Google Analytics 4 (D176): the property choice, "Szukaj
// ponownie" and "Odłącz". Connecting is a plain link to
// /api/google/connect?product=ga.
import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import {
  chooseGaPropertyAction,
  disconnectGaAction,
  relocateGaAction,
} from "@/app/app/sites/google-actions.js";
import { Button } from "@/components/ui.js";

function Result({ state }) {
  const t = useTranslations("Analytics");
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

/** `options`: [{ value, label, hint }]; radios, so the account names show. */
export function GaPropertyChoice({ siteId, current, options }) {
  const t = useTranslations("Analytics");
  const [state, action, pending] = useActionState(chooseGaPropertyAction, null);
  // Nothing picked until the person picks, unless the address matched (F14).
  const [picked, setPicked] = useState(current ?? null);
  return (
    <form action={action} className="grid gap-3">
      <input type="hidden" name="siteId" value={siteId} />
      <fieldset className="grid gap-2">
        <legend className="sr-only">{t("choose.title")}</legend>
        {options.map((o) => (
          <label key={o.value} className="flex items-start gap-2.5 text-sm">
            <input
              type="radio"
              name="property"
              value={o.value}
              defaultChecked={o.value === current}
              onChange={() => setPicked(o.value)}
              className="mt-1"
            />
            <span className="grid gap-0.5">
              <span>{o.label}</span>
              {o.hint ? <span className="text-muted text-xs">{o.hint}</span> : null}
            </span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="smallPrimary" loading={pending} disabled={!picked}>
          {t("choose.save")}
        </Button>
        <Result state={state} />
      </div>
    </form>
  );
}

export function GaRelocateButton({ siteId }) {
  const t = useTranslations("Analytics");
  const [state, action, pending] = useActionState(relocateGaAction, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="siteId" value={siteId} />
      <Button variant="small" loading={pending}>
        {t("relocate")}
      </Button>
      <Result state={state} />
    </form>
  );
}

export function GaDisconnectButton({ siteId }) {
  const t = useTranslations("Analytics");
  const [state, action, pending] = useActionState(disconnectGaAction, null);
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
