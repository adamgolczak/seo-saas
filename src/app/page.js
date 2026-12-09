import { getTranslations } from "next-intl/server";
import { ButtonLink } from "@/components/ui.js";
import { LegalLinks } from "@/components/legal/legal-links.js";
import { Logo } from "@/components/brand/logo.js";

const POINTS = ["seo", "trust", "auto"];

export default async function Home() {
  const t = await getTranslations("Home");
  return (
    <main className="short:gap-5 short:py-6 mx-auto grid min-h-dvh max-w-2xl content-center gap-8 px-4 py-12 leading-relaxed">
      <p>
        <Logo label={t("brand")} className="text-[1.75rem]" />
      </p>
      <div className="short:gap-3 grid gap-4">
        <h1 className="short:sm:text-[2rem] short:leading-tight text-3xl font-semibold tracking-[-0.02em] text-balance sm:text-4xl">
          {t("heading")}
        </h1>
        <p className="short:text-base text-lg text-pretty">{t("lead")}</p>
      </div>
      <ul aria-label={t("pointsLabel")} className="grid gap-2">
        {POINTS.map((key) => (
          <li key={key} className="flex gap-3">
            <span aria-hidden="true" className="text-accent">
              ✓
            </span>
            {t(`points.${key}`)}
          </li>
        ))}
      </ul>
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <ButtonLink variant="primary" href="/signup">
            {t("signup")}
          </ButtonLink>
          <ButtonLink href="/login">{t("login")}</ButtonLink>
          <span className="text-muted">{t("price")}</span>
        </div>
        <p className="text-muted">{t("status")}</p>
      </div>
      <LegalLinks className="short:mt-1 mt-4" />
    </main>
  );
}
