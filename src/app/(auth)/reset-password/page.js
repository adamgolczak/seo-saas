import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { Card } from "@/components/ui.js";
import { ResetForm } from "@/components/auth/reset-form.js";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-constants.js";

export default async function ResetPasswordPage() {
  const t = await getTranslations("Auth.reset");
  return (
    <Card title={t("title")}>
      {/* Reads the token from the URL, so it renders at request time. */}
      <Suspense>
        <ResetForm minPasswordLength={MIN_PASSWORD_LENGTH} />
      </Suspense>
    </Card>
  );
}
