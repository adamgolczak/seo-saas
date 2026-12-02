"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Button, Notice } from "@/components/ui.js";
import { confirmConnectAction } from "@/app/app/connect/actions.js";

export function ConnectForm({ params }) {
  const t = useTranslations("Connect");
  const [state, action, pending] = useActionState(confirmConnectAction, null);
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="site_url" value={params.siteUrl} />
      <input type="hidden" name="return_url" value={params.returnUrl} />
      <input type="hidden" name="state" value={params.state} />
      <input type="hidden" name="challenge" value={params.challenge} />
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
