// "Przegląd" (site overview). Interim version: connection state, company
// profile and calendar. Rebuilt as the dashboard at the end of M5 (D68,
// docs/ux-plan.md 3.1). Connection details live on ./connection.
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import {
  Notice,
  PageHeader,
  PageSkeleton,
  Panel,
  ProgressSteps,
  TextLink,
} from "@/components/ui.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite, siteHost } from "@/lib/sites.js";
import { StartBriefButton } from "@/components/app/brief-forms.js";
import { ACTIVE_STATUSES, getLatestRun, getLatestVersion } from "@/lib/brief/runs.js";
import { briefProgress, progressProps } from "@/lib/progress.js";
import { LiveRefresh } from "@/components/app/live-refresh.js";

export default async function SitePage({ params }) {
  const t = await getTranslations("Common");
  return (
    <Suspense fallback={<PageSkeleton label={t("loading")} />}>
      <Site params={params} />
    </Suspense>
  );
}

async function Site({ params }) {
  const { id } = await params;
  const { user, customerId } = await requireCustomer();
  const site = await getCustomerSite(customerId, id);
  if (!site) notFound();
  const t = await getTranslations("Sites");
  const tp = await getTranslations("Progress");
  const ts = await getTranslations("Shell.site");
  const isAdmin = user.role === "admin";
  const live = site.connectionStatus === "connected" || site.connectionStatus === "stale";
  const [briefVersion, briefRun] = await Promise.all([
    getLatestVersion(site.id),
    getLatestRun(site.id),
  ]);
  const briefState = !briefVersion
    ? "none"
    : site.activeBriefVersionId && briefVersion.status !== "draft"
      ? "approved"
      : "draft";
  const briefBusy = briefRun && ACTIVE_STATUSES.includes(briefRun.status);
  const status = ["connected", "stale", "pending", "disconnected"].includes(site.connectionStatus)
    ? site.connectionStatus
    : "pending";
  const connectionHref = `/app/sites/${site.id}/connection`;

  return (
    <div className="grid w-full max-w-5xl content-start gap-5">
      <LiveRefresh active={Boolean(briefBusy)} />
      <PageHeader
        title={t("overview.title")}
        sub={t("overview.sub", {
          host: siteHost(site.url) || site.name,
          status: ts(`status.${status}`),
        })}
      />
      {status === "stale" ? <Notice tone="warn">{t("staleNotice")}</Notice> : null}
      {status === "disconnected" ? <Notice tone="warn">{t("disconnectedNotice")}</Notice> : null}
      {status === "pending" ? <Notice>{t("pendingNotice")}</Notice> : null}
      {status !== "connected" ? (
        <p>
          <TextLink href={connectionHref}>{t("overview.connectionDetails")}</TextLink>
        </p>
      ) : null}

      <div className="grid items-start gap-4 md:grid-cols-2">
        <Panel title={t("brief.title")}>
          <p className="text-muted">{t("brief.lead")}</p>
          {briefBusy ? (
            <ProgressSteps {...progressProps(tp, briefProgress(briefRun), briefRun.updatedAt)} />
          ) : (
            <p className={briefState === "draft" ? "text-warn font-medium" : "font-medium"}>
              {t(`brief.state.${briefState}`)}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            {briefVersion || briefRun ? (
              <TextLink href={`/app/sites/${site.id}/brief`}>{t("brief.open")}</TextLink>
            ) : null}
            {briefVersion ? (
              <TextLink href={`/app/sites/${site.id}/authors`}>{t("brief.authors")}</TextLink>
            ) : null}
            {!briefVersion && !briefBusy && (live || isAdmin) ? (
              <StartBriefButton
                siteId={site.id}
                label={live ? t("brief.start") : t("brief.adminStart")}
                asLink={!live}
              />
            ) : null}
            {!briefVersion && !briefBusy && !live && !isAdmin ? (
              <p className="text-muted">{t("brief.connectFirst")}</p>
            ) : null}
          </div>
        </Panel>

        <Panel title={t("calendar.title")}>
          <p className="text-muted">{t("calendar.lead")}</p>
          {site.activeBriefVersionId ? (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <TextLink href={`/app/sites/${site.id}/calendar`}>{t("calendar.open")}</TextLink>
              <TextLink href={`/app/sites/${site.id}/keywords`}>{t("calendar.keywords")}</TextLink>
            </div>
          ) : (
            <p className="text-muted">{t("calendar.needsBrief")}</p>
          )}
        </Panel>
      </div>
    </div>
  );
}
