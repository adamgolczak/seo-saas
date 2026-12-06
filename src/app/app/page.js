import { Suspense } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import { Notice, PageHeader, PageSkeleton, Panel, TextLink } from "@/components/ui.js";
import { requireCustomer } from "@/lib/session.js";

export default async function DashboardPage() {
  const t = await getTranslations("Common");
  return (
    <div className="grid w-full max-w-3xl content-start gap-5">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Dashboard />
      </Suspense>
    </div>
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
      <PageHeader title={t("hello", { name: user.name })} sub={user.email} />
      {access?.pastDue ? <Notice tone="warn">{t("pastDueBanner")}</Notice> : null}
      <Panel>
        <Notice tone={access?.hasAccess ? "ok" : "warn"}>{t(`access.${reason}`, { date })}</Notice>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <TextLink href="/app/billing">{t("billingLink")}</TextLink>
          <TextLink href="/app/sites">{t("sitesLink")}</TextLink>
        </div>
      </Panel>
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
