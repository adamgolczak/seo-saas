import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { Card, Notice, TextLink } from "@/components/ui.js";
import { requireCustomer } from "@/lib/session.js";
import { parseConnectRequest } from "@/lib/plugin/connect.js";
import { findCustomerSiteByUrl, listCustomerSites } from "@/lib/sites.js";
import { ConnectForm } from "@/components/app/connect-form.js";

export default async function ConnectPage({ searchParams }) {
  const t = await getTranslations("Common");
  return (
    <Suspense fallback={<p className="text-muted px-4 py-8">{t("loading")}</p>}>
      <Connect searchParams={searchParams} />
    </Suspense>
  );
}

async function Connect({ searchParams }) {
  const params = await searchParams;
  const t = await getTranslations("Connect");
  const req = parseConnectRequest(params);
  if (!req.ok) {
    return (
      <Card title={t("title")}>
        <Notice tone="error">{t(`errors.${req.error}`)}</Notice>
      </Card>
    );
  }
  const { customerId, access } = await requireCustomer();
  if (!access?.hasAccess) {
    return (
      <Card title={t("title")}>
        <Notice tone="warn">{t("errors.noAccess")}</Notice>
        <TextLink href="/app/billing">{t("billing")}</TextLink>
      </Card>
    );
  }
  const existing = await findCustomerSiteByUrl(customerId, req.siteUrl);
  const others = existing ? [] : await listCustomerSites(customerId);
  return (
    <Card title={t("title")}>
      <p>{t("question", { url: req.siteUrl })}</p>
      {existing ? (
        <p className="text-muted text-sm">{t("existing", { name: existing.name })}</p>
      ) : (
        <p className="text-muted text-sm">{t("newSite")}</p>
      )}
      {others.length ? <p className="text-muted text-sm">{t("limitHint")}</p> : null}
      <ConnectForm params={req} />
    </Card>
  );
}
