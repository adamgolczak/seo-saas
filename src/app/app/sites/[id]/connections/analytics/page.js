// Połączenia → Google Analytics (D176 to D179, L.1): its own Google grant,
// so it may be another account than Search Console. Connect, the property
// search and choice, the state and disconnecting; the numbers are in
// Analityka.
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Breadcrumb, PageHeader, PageSkeleton, TextLink } from "@/components/ui.js";
import { LiveRefresh } from "@/components/app/live-refresh.js";
import { GaSection } from "@/components/app/ga-section.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { googleConfigured } from "@/lib/google/client.js";
import { gaAllowed, getGaConnection } from "@/lib/google/ga.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("googleAnalytics");

export default async function GoogleAnalyticsPage({ params, searchParams }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-form grid w-full content-start gap-8">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <GoogleAnalytics params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function GoogleAnalytics({ params, searchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const { scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const t = await getTranslations("Analytics");
  const tc = await getTranslations("Connections");
  const tb = await getTranslations("Brief");
  const [conn, allowed] = await Promise.all([getGaConnection(site.id), gaAllowed(site.customerId)]);
  const status = conn?.status;

  return (
    <>
      <LiveRefresh
        active={
          status === "authorizing" ||
          status === "locating" ||
          (status === "connected" && !conn.syncedAt)
        }
      />
      <div className="grid gap-3">
        <Breadcrumb
          label={tb("crumb")}
          href={`/app/sites/${site.id}/connections`}
          parent={tc("title")}
          current={t("title")}
        />
        {/* Where the numbers are, at the top where people look (S22). */}
        <PageHeader
          title={t("title")}
          sub={t("sub")}
          actions={
            status === "connected" ? (
              <TextLink href={`/app/sites/${site.id}/analytics`}>{t("openAnalytics")}</TextLink>
            ) : null
          }
        />
      </div>
      <GaSection
        site={site}
        conn={conn}
        allowed={allowed}
        configured={googleConfigured()}
        flag={sp?.ga}
      />
    </>
  );
}
