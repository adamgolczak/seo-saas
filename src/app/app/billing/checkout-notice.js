"use client";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Notice } from "@/components/ui.js";

export function CheckoutNotice() {
  const t = useTranslations("Billing");
  const status = useSearchParams().get("checkout");
  if (status === "success") return <Notice tone="ok">{t("success")}</Notice>;
  if (status === "error") return <Notice tone="error">{t("unavailable")}</Notice>;
  return null;
}
