import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { Card, Notice, TextLink, PageSkeleton } from "@/components/ui.js";
import { requireCustomer } from "@/lib/session.js";
import { parseConnectRequest, returnTo } from "@/lib/plugin/connect.js";
import { homeUrlKey } from "@/lib/plugin/url-key.js";
import {
  findCustomerSiteByUrl,
  findOtherCustomerSiteByKey,
  listCustomerSites,
} from "@/lib/sites.js";
import { logger } from "@/lib/logger.js";
import { ConnectForm } from "@/components/app/connect-form.js";

const log = logger.child({ mod: "connect" });

export default async function ConnectPage({ searchParams }) {
  const t = await getTranslations("Common");
  return (
    <Suspense fallback={<PageSkeleton label={t("loading")} />}>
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
  // D43: a URL another customer's site holds can't be connected here. The
  // exchange checks it again; this is so the customer sees why.
  const holder = await findOtherCustomerSiteByKey(homeUrlKey(req.siteUrl), customerId);
  if (holder) {
    log.info("connect refused: url taken", { customerId, heldBySite: holder.id });
    return (
      <Card title={t("title")}>
        <Notice tone="error">{t("errors.urlTaken")}</Notice>
        <a
          href={returnTo(req.returnUrl, { state: req.state, error: "url_taken" })}
          className="text-accent-hover decoration-accent/40 hover:decoration-accent text-sm underline underline-offset-4"
        >
          {t("backToWordPress")}
        </a>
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
