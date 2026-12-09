// Dziennik pracy (ux-plan §3.7, D67): what the app did for the site and
// why, newest first, from `site_events`. 50 entries per page; "Starsze
// wpisy" pages back by time.
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader, PageSkeleton, Panel, TextLink } from "@/components/ui.js";
import { ActivityList } from "@/components/app/activity-list.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { listEvents } from "@/lib/events.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("activity");

const PAGE = 50;

export default async function ActivityPage({ params, searchParams }) {
  const t = await getTranslations("Common");
  return (
    <div className="grid w-full max-w-3xl content-start gap-5">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Activity params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Activity({ params, searchParams }) {
  const { id } = await params;
  const { before: raw } = await searchParams;
  const { user, customerId, scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const before = typeof raw === "string" && !Number.isNaN(Date.parse(raw)) ? raw : null;
  const events = await listEvents(site.id, { limit: PAGE + 1, before });
  const shown = events.slice(0, PAGE);
  const t = await getTranslations("Activity");
  return (
    <>
      <PageHeader title={t("title")} sub={t("lead")} />
      <Panel>
        {shown.length ? (
          <ActivityList site={site} events={shown} pin={!before} isAdmin={user.role === "admin"} />
        ) : (
          <p className="text-muted text-sm">{before ? t("noOlder") : t("empty")}</p>
        )}
        {events.length > PAGE ? (
          <TextLink
            href={`/app/sites/${site.id}/activity?before=${encodeURIComponent(new Date(shown.at(-1).at).toISOString())}`}
            className="justify-self-start"
          >
            {t("older")}
          </TextLink>
        ) : null}
        {before ? (
          <TextLink href={`/app/sites/${site.id}/activity`} className="justify-self-start">
            {t("newest")}
          </TextLink>
        ) : null}
      </Panel>
    </>
  );
}
