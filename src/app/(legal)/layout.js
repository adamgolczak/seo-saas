import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { LegalLinks } from "@/components/legal/legal-links.js";

/** Public reading pages: terms and privacy policy (D116). */
export default async function LegalLayout({ children }) {
  const t = await getTranslations("Shell");
  return (
    <div className="mx-auto grid max-w-3xl gap-8 px-4 py-10 leading-relaxed">
      <Link href="/" className="text-base font-bold tracking-[-0.01em]">
        {t("brand")}
      </Link>
      {children}
      <LegalLinks />
    </div>
  );
}
