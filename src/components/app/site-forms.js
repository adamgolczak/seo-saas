"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { disconnectAction, syncNowAction, testPostAction } from "@/app/app/sites/actions.js";
import { ui } from "@/components/ui.js";

function Result({ state }) {
  const t = useTranslations("Sites");
  if (state?.error) return <span className="text-bad text-sm">{t(`errors.${state.error}`)}</span>;
  if (state?.message)
    return <span className="text-ok text-sm">{t(`messages.${state.message}`)}</span>;
  return null;
}

const linkButton = ui.link;

export function SyncButton({ siteId }) {
  const t = useTranslations("Sites");
  const [state, action, pending] = useActionState(syncNowAction, null);
  return (
    <form action={action} className="flex items-center gap-3">
      <input type="hidden" name="siteId" value={siteId} />
      {/* State changes: small outline buttons, not links (J.3). */}
      <button className={ui.small} disabled={pending}>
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
      <button className={ui.smallDanger} disabled={pending}>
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
