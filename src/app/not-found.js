// 404 for unmatched addresses and notFound() outside the panel (J.9): in
// Polish, on the plain page (no shell: the visitor may not be signed in).
import { getTranslations } from "next-intl/server";
import { ButtonLink } from "@/components/ui.js";

export default async function NotFound() {
  const t = await getTranslations("Errors.notFound");
  return (
    <main className="grid min-h-dvh place-items-center px-4 py-16">
      <div className="border-line bg-surface grid w-full max-w-md gap-4 rounded-xl border p-6 sm:p-8">
        <h1 className="page-title">{t("title")}</h1>
        <p className="text-sm leading-relaxed">{t("body")}</p>
        <div className="mt-2">
          <ButtonLink href="/app" variant="primary">
            {t("back")}
          </ButtonLink>
        </div>
      </div>
    </main>
  );
}
