"use client";
// Error boundary of the panel (J.9): a page that failed to render shows this
// inside the shell (sidebar and menu keep working), in Polish, with a retry
// and the digest to quote when writing to us. Next 16 passes `retry`.
import { useTranslations } from "next-intl";
import { Button, ButtonLink, PageHeader } from "@/components/ui.js";

export default function AppError({ error, retry }) {
  const t = useTranslations("Errors.error");
  const digest = error instanceof Error ? error.digest : undefined;
  return (
    <div role="alert" className="grid w-full max-w-3xl content-start gap-6">
      <PageHeader title={t("title")} sub={t("body")} />
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => retry()}>{t("retry")}</Button>
        <ButtonLink href="/app">{t("back")}</ButtonLink>
      </div>
      {digest ? (
        <p className="text-muted text-small tabular-nums">{t("digest", { digest })}</p>
      ) : null}
    </div>
  );
}
