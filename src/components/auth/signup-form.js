"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { authClient } from "@/lib/auth-client.js";
import { Button, Field, Notice, TextLink } from "@/components/ui.js";
import { authErrorKey } from "./errors.js";

export function SignupForm({ minPasswordLength }) {
  const t = useTranslations("Auth");
  const router = useRouter();
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    const { error } = await authClient.signUp.email({
      name: String(form.get("name")).trim(),
      email: String(form.get("email")).trim(),
      password: String(form.get("password")),
      callbackURL: "/app",
    });
    setPending(false);
    if (error) return setError(authErrorKey(error));
    router.push("/check-email");
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <Field label={t("name")} name="name" autoComplete="name" required maxLength={200} />
      <Field label={t("email")} name="email" type="email" autoComplete="email" required />
      <Field
        label={t("password")}
        name="password"
        type="password"
        autoComplete="new-password"
        minLength={minPasswordLength}
        hint={t("passwordHint", { min: minPasswordLength })}
        required
      />
      {error ? <Notice tone="error">{t(`errors.${error}`)}</Notice> : null}
      <Button type="submit" disabled={pending}>
        {t("signup.submit")}
      </Button>
      <p className="text-sm">
        {t("signup.haveAccount")} <TextLink href="/login">{t("signup.loginLink")}</TextLink>
      </p>
    </form>
  );
}
