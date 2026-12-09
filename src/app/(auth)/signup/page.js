import { getTranslations } from "next-intl/server";
import { Card } from "@/components/ui.js";
import { SignupForm } from "@/components/auth/signup-form.js";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-constants.js";

export default async function SignupPage() {
  const t = await getTranslations("Auth.signup");
  return (
    <Card title={t("title")} lead={t("lead")}>
      <SignupForm minPasswordLength={MIN_PASSWORD_LENGTH} />
    </Card>
  );
}
