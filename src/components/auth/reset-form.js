"use client";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { authClient } from "@/lib/auth-client.js";
import { Button, Field, Notice, TextLink } from "@/components/ui.js";
import { authErrorKey } from "./errors.js";

export function ResetForm({ minPasswordLength }) {
  const t = useTranslations("Auth");
  const params = useSearchParams();
  const token = params.get("token");
  const [state, setState] = useState({ done: false, error: null, pending: false });

  if (!token || params.get("error")) {
    return (
      <div className="grid gap-4">
        <Notice tone="error">{t("reset.invalidLink")}</Notice>
        <TextLink href="/forgot-password">{t("reset.requestNew")}</TextLink>
      </div>
    );
  }

  if (state.done) {
    return (
      <div className="grid gap-4">
        <Notice tone="ok">{t("reset.done")}</Notice>
        <TextLink href="/login">{t("login.submit")}</TextLink>
      </div>
    );
  }

  async function onSubmit(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setState({ done: false, error: null, pending: true });
    const { error } = await authClient.resetPassword({
      newPassword: String(form.get("password")),
      token,
    });
    setState({ done: !error, error: authErrorKey(error), pending: false });
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <Field
        label={t("newPassword")}
        name="password"
        type="password"
        autoComplete="new-password"
        minLength={minPasswordLength}
        hint={t("passwordHint", { min: minPasswordLength })}
        required
      />
      {state.error ? <Notice tone="error">{t(`errors.${state.error}`)}</Notice> : null}
      <Button type="submit" disabled={state.pending}>
        {t("reset.submit")}
      </Button>
    </form>
  );
}
