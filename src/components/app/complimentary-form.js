"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { setComplimentaryAction } from "@/app/admin/actions.js";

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
        className="rounded border border-neutral-300 bg-transparent px-2 py-1 dark:border-neutral-700"
      />
      <input
        name="note"
        defaultValue={note ?? ""}
        placeholder={t("note")}
        aria-label={t("note")}
        maxLength={500}
        className="w-40 rounded border border-neutral-300 bg-transparent px-2 py-1 dark:border-neutral-700"
      />
      <button name="intent" value="set" disabled={pending} className="underline">
        {t("set")}
      </button>
      {until ? (
        <button name="intent" value="clear" disabled={pending} className="underline">
          {t("clear")}
        </button>
      ) : null}
      {state?.error ? <span className="text-red-600">{t(state.error)}</span> : null}
      {state?.ok ? <span className="text-green-700">{t("saved")}</span> : null}
    </form>
  );
}
