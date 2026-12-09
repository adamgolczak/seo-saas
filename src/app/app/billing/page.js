import { Suspense } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import { Button, Notice, PageHeader, PageSkeleton, Panel } from "@/components/ui.js";
import { requireCustomer } from "@/lib/session.js";
import { polarConfigured } from "@/lib/polar.js";
import { getOwner } from "@/lib/team.js";
import { openPortal, startCheckout } from "./actions.js";
import { CheckoutNotice } from "./checkout-notice.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("billing");

export default async function BillingPage() {
  const t = await getTranslations("Common");
  return (
    <div className="grid w-full max-w-3xl content-start gap-5">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Billing />
      </Suspense>
    </div>
  );
}

async function Billing() {
  const { customerId, isOwner, access } = await requireCustomer();
  const t = await getTranslations("Billing");
  const format = await getFormatter();
  const date = access?.accessUntil
    ? format.dateTime(access.accessUntil, { dateStyle: "long" })
    : "";
  const complimentary = access?.reason === "complimentary";
  const subscribed = access?.reason?.startsWith("subscription_");
  // Billing is the owner's (D108): a member only sees who to ask.
  if (!isOwner) {
    const owner = await getOwner(customerId);
    return (
      <>
        <PageHeader title={t("title")} />
        <Notice tone={access?.hasAccess ? "info" : "warn"}>
          {t(access?.hasAccess ? "memberNote" : "memberNoAccess", {
            name: owner?.name ?? "",
            email: owner?.email ?? "",
          })}
        </Notice>
      </>
    );
  }
  return (
    <>
      <PageHeader title={t("title")} />
      <CheckoutNotice />
      <Panel>
        <p className="font-semibold">{t("plan")}</p>
        <p className="text-muted">{t("price")}</p>
      </Panel>
      {complimentary ? <Notice tone="ok">{t("complimentary", { date })}</Notice> : null}
      {subscribed ? <Notice tone="ok">{t("hasAccess")}</Notice> : null}
      {!access?.hasAccess && polarConfigured() ? (
        <form action={startCheckout}>
          <Button type="submit">{t("subscribe")}</Button>
        </form>
      ) : null}
      {!access?.hasAccess && !polarConfigured() ? (
        <Notice tone="warn">{t("unavailable")}</Notice>
      ) : null}
      {subscribed || access?.reason === "none" ? (
        <form action={openPortal}>
          <Button type="submit" variant="secondary">
            {t("manage")}
          </Button>
        </form>
      ) : null}
    </>
  );
}
