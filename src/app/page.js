import { getTranslations } from "next-intl/server";
import { Check } from "lucide-react";
import { ButtonLink } from "@/components/ui.js";
import { LegalLinks } from "@/components/legal/legal-links.js";
import { Logo } from "@/components/brand/logo.js";

const POINTS = ["seo", "trust", "auto"];

// Fits one laptop screen (short: variant, D163); the draft-version note sits
// 16px from the bottom, out of the content.
export default async function Home() {
  const t = await getTranslations("Home");
  return (
    <div className="flex min-h-dvh flex-col">
      <main className="short:py-6 mx-auto grid w-full max-w-2xl flex-1 content-center px-4 py-12">
        <p className="short:mb-8 mb-12">
          <Logo label={t("brand")} className="text-[2rem]" />
        </p>
        <div className="short:gap-4 grid gap-5">
          <h1 className="short:sm:text-[2.25rem] text-[2rem] leading-[1.15] font-semibold tracking-[-0.025em] text-balance sm:text-[2.5rem]">
            {t("heading")}
          </h1>
          <p className="text-muted short:text-base text-lg leading-relaxed text-pretty">
            {t("lead")}
          </p>
        </div>
        <ul
          aria-label={t("pointsLabel")}
          className="short:mt-7 short:gap-3 mt-10 grid gap-4 text-[0.9375rem] leading-snug"
        >
          {POINTS.map((key) => (
            <li key={key} className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="bg-accent-soft text-accent mt-px inline-grid size-5 flex-none place-items-center rounded-full"
              >
                <Check size={12} strokeWidth={3} />
              </span>
              {t(`points.${key}`)}
            </li>
          ))}
        </ul>
        <div className="short:mt-8 mt-11 flex flex-wrap items-center gap-3">
          <ButtonLink variant="primary" href="/signup">
            {t("signup")}
          </ButtonLink>
          <ButtonLink href="/login">{t("login")}</ButtonLink>
          <span className="text-muted ml-1">{t("price")}</span>
        </div>
        <LegalLinks className="short:mt-6 mt-9" />
      </main>
      <p className="text-muted text-small pb-4 text-center">{t("status")}</p>
    </div>
  );
}
