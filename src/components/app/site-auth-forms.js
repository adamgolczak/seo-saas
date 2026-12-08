"use client";
// Ustawienia → "Hasło do strony" (D139): the site's .htaccess login.
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { siteAuthAction } from "@/app/app/sites/site-auth-actions.js";
import { ui } from "@/components/ui.js";

export function SiteAuthForm({ siteId, user }) {
  const t = useTranslations("Settings.siteAuth");
  const [state, action, pending] = useActionState(siteAuthAction, null);
  return (
    <form action={action} className="grid gap-3">
      <input type="hidden" name="siteId" value={siteId} />
      {user ? <p className="text-sm">{t("set", { user })}</p> : null}
      <details className="grid gap-3" open={!user || undefined}>
        {user ? (
          <summary className="cursor-pointer text-sm font-medium">{t("change")}</summary>
        ) : null}
        <div className="mt-1 grid gap-4">
          <label className="grid gap-1 text-sm">
            <span className="font-medium">{t("user")}</span>
            <input
              name="user"
              autoComplete="off"
              defaultValue={user ?? ""}
              className={ui.input}
              disabled={pending}
              maxLength={200}
            />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium">{t("password")}</span>
            <input
              name="password"
              type="password"
              autoComplete="new-password"
              className={ui.input}
              disabled={pending}
              maxLength={200}
            />
            <span className="text-muted text-xs">{t("passwordHint")}</span>
          </label>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button name="intent" value="save" className={ui.secondary} disabled={pending}>
              {t("save")}
            </button>
          </div>
        </div>
      </details>
      {user ? (
        <button
          name="intent"
          value="clear"
          className={`${ui.danger} justify-self-start`}
          disabled={pending}
          onClick={(e) => {
            if (!window.confirm(t("clearConfirm"))) e.preventDefault();
          }}
        >
          {t("clear")}
        </button>
      ) : null}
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
    </form>
  );
}
