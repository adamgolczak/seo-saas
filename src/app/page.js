import { getTranslations } from "next-intl/server";

export default async function Home() {
  const t = await getTranslations("Home");
  return (
    <main className="mx-auto grid max-w-2xl gap-4 px-4 py-16 leading-relaxed">
      <h1 className="text-3xl font-semibold">{t("heading")}</h1>
      <p>{t("lead")}</p>
      <p className="text-muted">{t("status")}</p>
    </main>
  );
}
