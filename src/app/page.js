import { getTranslations } from "next-intl/server";
import { ButtonLink } from "@/components/ui.js";
import { LegalLinks } from "@/components/legal/legal-links.js";

const POINTS = ["keywords", "articles", "publish"];

export default async function Home() {
  const t = await getTranslations("Home");
  return (
    <main className="mx-auto grid min-h-screen max-w-2xl content-center gap-8 px-4 py-16 leading-relaxed">
      <p className="text-base font-bold tracking-[-0.01em]">{t("brand")}</p>
      <div className="grid gap-4">
        <h1 className="text-3xl font-semibold tracking-[-0.02em] text-balance sm:text-4xl">
          {t("heading")}
        </h1>
        <p className="text-lg text-pretty">{t("lead")}</p>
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
      <LegalLinks className="mt-4" />
    </main>
  );
}
