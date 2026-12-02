"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { disconnectAction, syncNowAction, testPostAction } from "@/app/app/sites/actions.js";

function Result({ state }) {
  const t = useTranslations("Sites");
  if (state?.error)
    return <span className="text-sm text-red-600">{t(`errors.${state.error}`)}</span>;
  if (state?.message)
    return <span className="text-sm text-green-700">{t(`messages.${state.message}`)}</span>;
  return null;
}

const linkButton = "text-sm underline underline-offset-4 disabled:opacity-50";

export function SyncButton({ siteId }) {
  const t = useTranslations("Sites");
  const [state, action, pending] = useActionState(syncNowAction, null);
  return (
    <form action={action} className="flex items-center gap-3">
      <input type="hidden" name="siteId" value={siteId} />
      <button className={linkButton} disabled={pending}>
        {t("syncNow")}
      </button>
      <Result state={state} />
    </form>
  );
}

export function DisconnectButton({ siteId }) {
  const t = useTranslations("Sites");
  const [state, action, pending] = useActionState(disconnectAction, null);
  return (
    <form
      action={action}
      className="flex items-center gap-3"
      onSubmit={(e) => {
        if (!window.confirm(t("disconnectConfirm"))) e.preventDefault();
      }}
    >
      <input type="hidden" name="siteId" value={siteId} />
      <button className={`${linkButton} text-red-700 dark:text-red-300`} disabled={pending}>
        {t("disconnect")}
      </button>
      <Result state={state} />
    </form>
  );
}

export function TestPostForm({ siteId }) {
  const t = useTranslations("Sites");
  const [state, action, pending] = useActionState(testPostAction, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-4">
      <input type="hidden" name="siteId" value={siteId} />
      <button name="intent" value="publish" className={linkButton} disabled={pending}>
        {t("test.publish")}
      </button>
      <button name="intent" value="update" className={linkButton} disabled={pending}>
        {t("test.update")}
      </button>
      <button name="intent" value="unpublish" className={linkButton} disabled={pending}>
        {t("test.unpublish")}
      </button>
      <Result state={state} />
    </form>
  );
}
