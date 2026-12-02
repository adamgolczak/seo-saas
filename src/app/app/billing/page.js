import { Suspense } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import { Button, Notice, TextLink } from "@/components/ui.js";
import { requireCustomer } from "@/lib/session.js";
import { polarConfigured } from "@/lib/polar.js";
import { openPortal, startCheckout } from "./actions.js";
import { CheckoutNotice } from "./checkout-notice.js";

export default async function BillingPage() {
  const t = await getTranslations("Common");
  return (
    <main className="mx-auto grid max-w-4xl gap-6 px-4 py-8">
      <Suspense fallback={<p className="text-muted">{t("loading")}</p>}>
        <Billing />
      </Suspense>
    </main>
  );
}

async function Billing() {
  const { access } = await requireCustomer();
  const t = await getTranslations("Billing");
  const format = await getFormatter();
  const date = access?.accessUntil
    ? format.dateTime(access.accessUntil, { dateStyle: "long" })
    : "";
  const complimentary = access?.reason === "complimentary";
  const subscribed = access?.reason?.startsWith("subscription_");
  return (
    <>
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <CheckoutNotice />
      <section className="grid gap-2 rounded-md border border-neutral-300 p-4 dark:border-neutral-700">
        <p className="font-medium">{t("plan")}</p>
        <p>{t("price")}</p>
      </section>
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
          <button type="submit" className="text-sm underline underline-offset-4">
            {t("manage")}
          </button>
        </form>
      ) : null}
      <p>
        <TextLink href="/app">{t("back")}</TextLink>
      </p>
    </>
  );
}
