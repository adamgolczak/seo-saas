import { getTranslations } from "next-intl/server";
import { TextLink } from "@/components/ui.js";

/** Footer links to the terms and privacy policy (D116). */
export async function LegalLinks({ className = "" }) {
  const t = await getTranslations("Legal");
  return (
    <nav aria-label={t("terms")} className={`text-muted flex gap-4 text-sm ${className}`}>
      <TextLink href="/regulamin">{t("terms")}</TextLink>
      <TextLink href="/prywatnosc">{t("privacy")}</TextLink>
    </nav>
  );
}
