"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Button, Notice, ui } from "@/components/ui.js";
import { acceptLegalAction } from "@/app/(auth)/zgody/actions.js";

export function AcceptLegalForm({ next }) {
  const t = useTranslations("Legal.accept");
  const [state, action, pending] = useActionState(acceptLegalAction, null);
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="next" value={next} />
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="accept" required className={`${ui.checkbox} mt-0.5`} />
        <span>
          {t.rich("checkbox", {
            terms: (c) => (
              <a href="/regulamin" target="_blank" className={ui.link}>
                {c}
              </a>
            ),
            privacy: (c) => (
              <a href="/prywatnosc" target="_blank" className={ui.link}>
                {c}
              </a>
            ),
          })}
        </span>
      </label>
      {state?.error ? <Notice tone="error">{t(state.error)}</Notice> : null}
      <Button type="submit" loading={pending}>
        {t("submit")}
      </Button>
    </form>
  );
}
