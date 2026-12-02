import { getTranslations } from "next-intl/server";
import { Card } from "@/components/ui.js";
import { LoginForm } from "@/components/auth/login-form.js";

export default async function LoginPage() {
  const t = await getTranslations("Auth.login");
  return (
    <Card title={t("title")}>
      <LoginForm />
    </Card>
  );
}
