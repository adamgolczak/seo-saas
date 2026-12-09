"use client";
import { useActionState, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button, Notice } from "@/components/ui.js";
import { acceptLegalAction } from "@/app/(auth)/zgody/actions.js";

const docLink = "text-accent-hover font-medium underline underline-offset-2 hover:no-underline";

/**
 * The terms checkbox (D116) for sign-up and the "Akceptuję" screen: a 20px
 * box on a 44px row, the documents linked inside the sentence (new tab;
 * D164 replaces F28's separate line), and a Polish error instead of the
 * browser's bubble (F27).
 */
export function LegalConsent({ name, error, onChange, inputRef }) {
  const t = useTranslations("Legal.accept");
  const id = `${name}-checkbox`;
  return (
    <div className="grid gap-1.5 text-sm">
      <div className="flex min-h-11 items-center gap-3">
        <input
          ref={inputRef}
          id={id}
          type="checkbox"
          name={name}
          className="accent-accent size-5 flex-none cursor-pointer"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={onChange}
        />
        <label htmlFor={id} className="cursor-pointer leading-snug">
          {t.rich("checkbox", {
            terms: (c) => (
              <a href="/regulamin" target="_blank" className={docLink}>
                {c}
              </a>
            ),
            privacy: (c) => (
              <a href="/prywatnosc" target="_blank" className={docLink}>
                {c}
              </a>
            ),
          })}
        </label>
      </div>
      {error ? (
        <p id={`${id}-error`} className="text-bad pl-8">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function AcceptLegalForm({ next }) {
  const t = useTranslations("Legal.accept");
  const [state, action, pending] = useActionState(acceptLegalAction, null);
  const [missing, setMissing] = useState(false);
  const box = useRef(null);
  const fieldError = missing || state?.error === "required" ? t("required") : null;
  return (
    <form
      action={action}
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        if (box.current?.checked) return;
        e.preventDefault();
        setMissing(true);
        box.current?.focus();
      }}
    >
      <input type="hidden" name="next" value={next} />
      <LegalConsent
        name="accept"
        inputRef={box}
        error={fieldError}
        onChange={(e) => e.target.checked && setMissing(false)}
      />
      {state?.error && state.error !== "required" ? (
        <Notice tone="error">{t(state.error)}</Notice>
      ) : null}
      <Button type="submit" loading={pending}>
        {t("submit")}
      </Button>
    </form>
  );
}
