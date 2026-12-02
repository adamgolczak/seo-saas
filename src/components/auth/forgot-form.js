"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { authClient } from "@/lib/auth-client.js";
import { Button, Field, Notice, TextLink } from "@/components/ui.js";
import { authErrorKey } from "./errors.js";

export function ForgotForm() {
  const t = useTranslations("Auth");
  const [state, setState] = useState({ sent: false, error: null, pending: false });

  async function onSubmit(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setState({ sent: false, error: null, pending: true });
    const { error } = await authClient.requestPasswordReset({
      email: String(form.get("email")).trim(),
      redirectTo: "/reset-password",
    });
    // Same answer whether or not the account exists (no account probing).
    const key = error?.status === 429 ? authErrorKey(error) : null;
    setState({ sent: !key, error: key, pending: false });
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <p className="text-muted">{t("forgot.lead")}</p>
      <Field label={t("email")} name="email" type="email" autoComplete="email" required />
      {state.sent ? <Notice tone="ok">{t("forgot.sent")}</Notice> : null}
      {state.error ? <Notice tone="error">{t(`errors.${state.error}`)}</Notice> : null}
      <Button type="submit" disabled={state.pending}>
        {t("forgot.submit")}
      </Button>
      <p className="text-sm">
        <TextLink href="/login">{t("forgot.back")}</TextLink>
      </p>
    </form>
  );
}
