import { getTranslations } from "next-intl/server";
import { Check } from "lucide-react";
import Link from "next/link";
import { ButtonLink, TextLink } from "@/components/ui.js";
import { Logo } from "@/components/brand/logo.js";

const POINTS = ["seo", "trust", "auto"];

// One screen (D163): a bar with the logo and "Zaloguj się", one centred
// message with one action, and a quiet footer line (legal links and the
// draft-version note, 16px from the bottom).
export default async function Home() {
  const t = await getTranslations("Home");
  const tLegal = await getTranslations("Legal");
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-5 py-5 sm:px-8">
        <Logo label={t("brand")} className="text-[1.5rem]" />
        <TextLink href="/login" className="font-medium">
          {t("login")}
        </TextLink>
      </header>
      <main className="short:gap-8 mx-auto grid w-full max-w-4xl flex-1 content-center justify-items-center gap-10 px-5 py-10 text-center">
        <div className="grid justify-items-center gap-5">
          <h1 className="text-[2.25rem] leading-[1.1] font-semibold tracking-[-0.03em] text-balance sm:text-[3.25rem]">
            {t("heading")}
          </h1>
          <p className="text-muted max-w-2xl text-lg leading-relaxed text-pretty">{t("lead")}</p>
        </div>
        <div className="grid justify-items-center gap-3">
          <ButtonLink variant="primary" size="lg" href="/signup" className="px-6 text-[0.9375rem]">
            {t("signup")}
          </ButtonLink>
          <span className="text-muted text-small">{t("price")}</span>
        </div>
        <ul
          aria-label={t("pointsLabel")}
          className="text-muted flex flex-wrap justify-center gap-x-7 gap-y-2"
        >
          {POINTS.map((key) => (
            <li key={key} className="flex items-center gap-2">
              <Check aria-hidden="true" size={15} strokeWidth={2.5} className="text-accent" />
              {t(`points.${key}`)}
            </li>
          ))}
        </ul>
      </main>
      <footer className="text-muted text-small flex flex-wrap items-center justify-center gap-x-5 gap-y-1 px-5 pb-4">
        <nav aria-label={tLegal("terms")} className="flex gap-5">
          <Link href="/regulamin" className="hover:text-ink">
            {tLegal("terms")}
          </Link>
          <Link href="/prywatnosc" className="hover:text-ink">
            {tLegal("privacy")}
          </Link>
        </nav>
        <span aria-hidden="true" className="max-sm:hidden">
          ·
        </span>
        <span>{t("status")}</span>
      </footer>
    </div>
  );
}
