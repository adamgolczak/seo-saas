"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { authClient } from "@/lib/auth-client.js";
import { Button, Field, Notice, TextLink } from "@/components/ui.js";
import { LegalConsent } from "@/components/legal/accept-legal-form.js";
import { authErrorKey } from "./errors.js";

export function SignupForm({ minPasswordLength }) {
  const t = useTranslations("Auth");
  const router = useRouter();
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);
  const [legalMissing, setLegalMissing] = useState(false);
  const legalBox = useRef(null);

  async function onSubmit(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    if (form.get("acceptLegal") !== "on") {
      setLegalMissing(true);
      legalBox.current?.focus();
      return;
    }
    setPending(true);
    setError(null);
    const { error } = await authClient.signUp.email({
      name: String(form.get("name")).trim(),
      email: String(form.get("email")).trim(),
      password: String(form.get("password")),
      callbackURL: "/app",
      // Checked on the server too (D116); stored with the date and version.
      acceptLegal: form.get("acceptLegal") === "on",
    });
    setPending(false);
    if (error) return setError(authErrorKey(error));
    router.push("/check-email");
  }

  return (
    <form onSubmit={onSubmit} className="short:gap-4 grid gap-5">
      <Field label={t("name")} name="name" autoComplete="name" size="lg" required maxLength={200} />
      <Field label={t("email")} name="email" type="email" autoComplete="email" size="lg" required />
      <Field
        label={t("password")}
        name="password"
        type="password"
        autoComplete="new-password"
        size="lg"
        minLength={minPasswordLength}
        hint={t("passwordHint", { min: minPasswordLength })}
        required
      />
      <LegalConsent
        name="acceptLegal"
        inputRef={legalBox}
        error={legalMissing ? t("errors.LEGAL_NOT_ACCEPTED") : null}
        onChange={(e) => e.target.checked && setLegalMissing(false)}
      />
      {error ? <Notice tone="error">{t(`errors.${error}`)}</Notice> : null}
      <Button type="submit" size="lg" loading={pending}>
        {t("signup.submit")}
      </Button>
      <p className="border-line text-muted border-t pt-5 text-center text-sm">
        {t("signup.haveAccount")} <TextLink href="/login">{t("signup.loginLink")}</TextLink>
      </p>
    </form>
  );
}
