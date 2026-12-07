import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { LegalDocument } from "@/components/legal/legal-document.js";
import { PageSkeleton } from "@/components/ui.js";

export async function generateMetadata() {
  const t = await getTranslations("Legal");
  return { title: t("privacy") };
}

export default async function Page() {
  const t = await getTranslations("Common");
  return (
    <Suspense fallback={<PageSkeleton label={t("loading")} />}>
      <LegalDocument page="privacyPage" />
    </Suspense>
  );
}
