import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { LegalLinks } from "@/components/legal/legal-links.js";
import { Logo } from "@/components/brand/logo.js";

export default async function AuthLayout({ children }) {
  const t = await getTranslations("Shell");
  return (
    <div className="bg-surface-subtle short:gap-5 short:py-4 grid min-h-dvh content-center gap-7 px-4 py-12">
      <Link href="/" className="justify-self-center">
        <Logo label={t("brand")} className="text-[1.75rem]" />
      </Link>
      {children}
      <LegalLinks className="justify-self-center" />
    </div>
  );
}
