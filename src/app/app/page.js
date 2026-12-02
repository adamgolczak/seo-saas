import { Suspense } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import { Notice, TextLink } from "@/components/ui.js";
import { requireCustomer } from "@/lib/session.js";

export default async function DashboardPage() {
  const t = await getTranslations("Common");
  return (
    <main className="mx-auto grid max-w-4xl gap-6 px-4 py-8">
      <Suspense fallback={<p className="text-muted">{t("loading")}</p>}>
        <Dashboard />
      </Suspense>
    </main>
  );
}

async function Dashboard() {
  const { user, access } = await requireCustomer();
  const t = await getTranslations("Dashboard");
  const format = await getFormatter();
  const date = access?.accessUntil
    ? format.dateTime(access.accessUntil, { dateStyle: "long" })
    : "";
  const reason = access?.reason in ACCESS_KEYS ? access.reason : "none";
  return (
    <>
      <h1 className="text-2xl font-semibold">{t("hello", { name: user.name })}</h1>
      {access?.pastDue ? <Notice tone="warn">{t("pastDueBanner")}</Notice> : null}
      <Notice tone={access?.hasAccess ? "ok" : "warn"}>{t(`access.${reason}`, { date })}</Notice>
      <p>
        <TextLink href="/app/billing">{t("billingLink")}</TextLink>
      </p>
      <p>
        <TextLink href="/app/sites">{t("sitesLink")}</TextLink>
      </p>
    </>
  );
}

const ACCESS_KEYS = {
  complimentary: 1,
  subscription_active: 1,
  subscription_trialing: 1,
  subscription_past_due: 1,
  subscription_canceled: 1,
  none: 1,
};
