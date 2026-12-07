"use client";
// Sign-up from a team invitation (D108): the address is the invited one and
// can't be changed; the link proves it, so the new login joins the team and
// is signed in at once (no verification e-mail).
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { authClient } from "@/lib/auth-client.js";
import { Button, Field, Notice } from "@/components/ui.js";
import { LegalConsent } from "@/components/legal/accept-legal-form.js";
import { authErrorKey } from "./errors.js";

export function InviteSignupForm({ token, email, minPasswordLength }) {
  const t = useTranslations("Auth");
  const router = useRouter();
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);
  const [legalMissing, setLegalMissing] = useState(false);
  const legalBox = useRef(null);
  const here = `/zaproszenie/${token}`;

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
    const password = String(form.get("password"));
    const signUp = await authClient.signUp.email({
      name: String(form.get("name")).trim(),
      email,
      password,
      // If joining failed and a verification e-mail went out, its link
      // brings the person back here to try again.
      callbackURL: here,
      acceptLegal: true,
      inviteToken: token,
    });
    if (signUp.error) {
      setPending(false);
      return setError(authErrorKey(signUp.error));
    }
    const signIn = await authClient.signIn.email({ email, password, callbackURL: "/app" });
    setPending(false);
    if (signIn.error) {
      if (signIn.error.code === "EMAIL_NOT_VERIFIED") return router.push("/check-email");
      return setError(authErrorKey(signIn.error));
    }
    router.push("/app");
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <Field label={t("email")} name="email" type="email" value={email} readOnly disabled />
      <Field label={t("invite.name")} name="name" autoComplete="name" required maxLength={200} />
      <Field
        label={t("password")}
        name="password"
        type="password"
        autoComplete="new-password"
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
      <Button type="submit" loading={pending}>
        {t("invite.submit")}
      </Button>
    </form>
  );
}
