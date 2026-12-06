"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { setComplimentaryAction } from "@/app/admin/actions.js";
import { ui } from "@/components/ui.js";

export function ComplimentaryForm({ customerId, until, note }) {
  const t = useTranslations("Admin");
  const [state, action, pending] = useActionState(setComplimentaryAction, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="customerId" value={customerId} />
      <input
        type="date"
        name="until"
        defaultValue={until ?? ""}
        aria-label={t("complimentaryUntil")}
        className={`${ui.input} w-auto`}
      />
      <input
        name="note"
        defaultValue={note ?? ""}
        placeholder={t("note")}
        aria-label={t("note")}
        maxLength={500}
        className={`${ui.input} w-44`}
      />
      <button name="intent" value="set" disabled={pending} className={ui.link}>
        {t("set")}
      </button>
      {until ? (
        <button name="intent" value="clear" disabled={pending} className={ui.link}>
          {t("clear")}
        </button>
      ) : null}
      {state?.error ? <span className="text-bad">{t(state.error)}</span> : null}
      {state?.ok ? <span className="text-ok">{t("saved")}</span> : null}
    </form>
  );
}
