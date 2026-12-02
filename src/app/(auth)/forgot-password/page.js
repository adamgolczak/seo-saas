import { getTranslations } from "next-intl/server";
import { Card } from "@/components/ui.js";
import { ForgotForm } from "@/components/auth/forgot-form.js";

export default async function ForgotPasswordPage() {
  const t = await getTranslations("Auth.forgot");
  return (
    <Card title={t("title")}>
      <ForgotForm />
    </Card>
  );
}
