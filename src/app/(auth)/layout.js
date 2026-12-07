import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { LegalLinks } from "@/components/legal/legal-links.js";

export default async function AuthLayout({ children }) {
  const t = await getTranslations("Shell");
  return (
    <div className="grid min-h-screen content-center gap-6 px-4 py-12">
      <Link href="/" className="justify-self-center text-base font-bold tracking-[-0.01em]">
        {t("brand")}
      </Link>
      {children}
      <LegalLinks className="justify-self-center" />
    </div>
  );
}
