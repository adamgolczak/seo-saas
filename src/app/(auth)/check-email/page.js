import { getTranslations } from "next-intl/server";
import { Card } from "@/components/ui.js";

export default async function CheckEmailPage() {
  const t = await getTranslations("Auth.checkEmail");
  return (
    <Card title={t("title")}>
      <p>{t("body")}</p>
    </Card>
  );
}
