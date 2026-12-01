import { getTranslations } from "next-intl/server";

export default async function Home() {
  const t = await getTranslations("Home");
  return (
    <main className="placeholder">
      <h1>{t("heading")}</h1>
      <p>{t("lead")}</p>
      <p className="muted">{t("status")}</p>
    </main>
  );
}
