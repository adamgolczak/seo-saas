"use client";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { authClient } from "@/lib/auth-client.js";
import { Button, Field, Notice, TextLink } from "@/components/ui.js";
import { authErrorKey } from "./errors.js";
import { safeNext } from "@/lib/safe-next.js";

export function LoginForm() {
  const t = useTranslations("Auth");
  const router = useRouter();
  const next = safeNext(useSearchParams().get("next"));
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    const { error } = await authClient.signIn.email({
      email: String(form.get("email")),
      password: String(form.get("password")),
      callbackURL: next,
    });
    setPending(false);
    if (error) return setError(authErrorKey(error));
    router.push(next);
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <Field label={t("email")} name="email" type="email" autoComplete="email" required />
      <Field
        label={t("password")}
        name="password"
        type="password"
        autoComplete="current-password"
        required
      />
      {error ? <Notice tone="error">{t(`errors.${error}`)}</Notice> : null}
      <Button type="submit" disabled={pending}>
        {t("login.submit")}
      </Button>
      <p className="text-sm">
        <TextLink href="/forgot-password">{t("login.forgot")}</TextLink>
      </p>
      <p className="text-sm">
        {t("login.noAccount")} <TextLink href="/signup">{t("login.signupLink")}</TextLink>
      </p>
    </form>
  );
}
