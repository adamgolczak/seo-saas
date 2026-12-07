// Review link pages (D108): public, no shell. Never indexed, and no
// referrer: the token in the address must not leak through the article's
// outgoing links.
import { getTranslations } from "next-intl/server";
import { LegalLinks } from "@/components/legal/legal-links.js";

export const metadata = {
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

export default async function ReviewLinkLayout({ children }) {
  const t = await getTranslations("Shell");
  return (
    <div className="mx-auto grid min-h-screen w-full max-w-6xl content-start gap-6 px-4 py-8 sm:py-12">
      <p className="text-base font-bold tracking-[-0.01em]">{t("brand")}</p>
      {children}
      <LegalLinks className="justify-self-center" />
    </div>
  );
}
