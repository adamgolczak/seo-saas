"use client";
import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { Button, Notice, ui } from "@/components/ui.js";
import { confirmConnectAction } from "@/app/app/connect/actions.js";

/**
 * Confirm the connection. `choices` (D137): the customer's sites this
 * WordPress could join when its address matches none of them, a subdomain
 * match first; `canAddNew`: the plan has room for another site.
 */
export function ConnectForm({ params, choices = [], canAddNew = true }) {
  const t = useTranslations("Connect");
  const [state, action, pending] = useActionState(confirmConnectAction, null);
  const first = choices.find((c) => c.match)?.id ?? (canAddNew ? "new" : choices[0]?.id);
  const [target, setTarget] = useState(first ?? "new");
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="site_url" value={params.siteUrl} />
      <input type="hidden" name="return_url" value={params.returnUrl} />
      <input type="hidden" name="state" value={params.state} />
      <input type="hidden" name="challenge" value={params.challenge} />
      {choices.length ? (
        <fieldset className="grid gap-2.5" disabled={pending}>
          <legend className={`${ui.label} mb-1`}>{t("join.legend")}</legend>
          {choices.map((c) => (
            <label key={c.id} className="grid grid-cols-[auto_1fr] items-start gap-x-2 text-sm">
              <input
                type="radio"
                name="target"
                value={c.id}
                checked={target === c.id}
                onChange={() => setTarget(c.id)}
                className={`${ui.checkbox} mt-0.5`}
              />
              <span>
                {t("join.site", { name: c.name, url: c.url })}
                {c.match ? <span className="text-muted"> · {t("join.match")}</span> : null}
              </span>
              {c.connectedTo ? (
                <span className="text-muted col-start-2 text-xs">
                  {t("join.replaces", { wp: c.connectedTo })}
                </span>
              ) : null}
            </label>
          ))}
          <label className="grid grid-cols-[auto_1fr] items-start gap-x-2 text-sm">
            <input
              type="radio"
              name="target"
              value="new"
              checked={target === "new"}
              onChange={() => setTarget("new")}
              disabled={!canAddNew}
              className={`${ui.checkbox} mt-0.5`}
            />
            <span className={canAddNew ? "" : "text-muted"}>{t("join.new")}</span>
            {canAddNew ? null : (
              <span className="text-muted col-start-2 text-xs">{t("limitHint")}</span>
            )}
          </label>
          {target !== "new" ? (
            <p className="text-muted text-xs">{t("join.hint", { url: params.siteUrl })}</p>
          ) : null}
        </fieldset>
      ) : null}
      {state?.error ? <Notice tone="error">{t(`errors.${state.error}`)}</Notice> : null}
      <Button type="submit" name="intent" value="connect" disabled={pending}>
        {t("confirm")}
      </Button>
      <button
        type="submit"
        name="intent"
        value="cancel"
        className="text-sm underline"
        disabled={pending}
      >
        {t("cancel")}
      </button>
    </form>
  );
}
