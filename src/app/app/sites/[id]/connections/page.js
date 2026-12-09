// "Połączenia" → "Przegląd połączeń" (D81): one card per connector with
// its dot, state and last check-in: WordPress and Google Search Console
// (17b, D170); more connectors (PrestaShop) get a card here later.
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { ChevronRight, Globe, LineChart } from "lucide-react";
import { PageHeader, PageSkeleton, StatusDot } from "@/components/ui.js";
import { ConnectionBadge } from "@/components/app/connection-badge.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite, siteHost } from "@/lib/sites.js";
import { pageTitle } from "@/lib/page-title.js";
import { getConnection } from "@/lib/google/connection.js";
import { propertyLabel } from "@/lib/google/match.js";

export const generateMetadata = pageTitle("connections");

export default async function ConnectionsPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-form grid w-full content-start gap-8">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Connections params={params} />
      </Suspense>
    </div>
  );
}

async function Connections({ params }) {
  const { id } = await params;
  const { customerId, scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const t = await getTranslations("Connections");
  const format = await getFormatter();
  const status = ["connected", "stale", "disconnected"].includes(site.connectionStatus)
    ? site.connectionStatus
    : "pending";
  const google = await getConnection(site.id);
  const gStatus = google?.status ?? "none";
  const gState =
    gStatus === "connected"
      ? "connected"
      : ["locating", "verifying"].includes(gStatus)
        ? "working"
        : ["failed", "reconnect"].includes(gStatus)
          ? "problem"
          : "none";
  const gDot = { connected: "ok", working: "progress", problem: "check", none: "empty" }[gState];
  const lastCheckin = site.lastCheckinAt
    ? format.dateTime(site.lastCheckinAt, { dateStyle: "medium", timeStyle: "short" })
    : t("never");

  return (
    <>
      <PageHeader title={t("title")} sub={t("sub")} />
      <ul className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
        <li>
          <Link
            href={`/app/sites/${site.id}/connections/wordpress`}
            className="border-line bg-surface hover:border-accent/50 group grid h-full gap-3 rounded-xl border p-4 transition-colors"
          >
            <div className="flex items-center gap-3">
              <span className="bg-ground text-muted grid size-9 flex-none place-items-center rounded-md">
                <Globe size={18} strokeWidth={1.7} aria-hidden="true" />
              </span>
              <div className="grid min-w-0 flex-1 gap-0.5">
                <p className="panel-title">{t("wordpress.name")}</p>
                <p className="text-muted text-small truncate">{siteHost(site.url) || site.name}</p>
              </div>
              <ChevronRight
                size={18}
                strokeWidth={1.7}
                aria-hidden="true"
                className="text-muted group-hover:text-accent flex-none transition-colors"
              />
            </div>
            <ConnectionBadge status={status} />
            <p className="text-muted text-small">
              {status === "pending"
                ? t("wordpress.pending")
                : t("wordpress.lastCheckin", { when: lastCheckin })}
            </p>
          </Link>
        </li>
        <li>
          <Link
            href={`/app/sites/${site.id}/connections/google`}
            className="border-line bg-surface hover:border-accent/50 group grid h-full gap-3 rounded-xl border p-4 transition-colors"
          >
            <div className="flex items-center gap-3">
              <span className="bg-ground text-muted grid size-9 flex-none place-items-center rounded-md">
                <LineChart size={18} strokeWidth={1.7} aria-hidden="true" />
              </span>
              <div className="grid min-w-0 flex-1 gap-0.5">
                <p className="panel-title">{t("google.name")}</p>
                <p className="text-muted text-small truncate">
                  {google?.googleEmail ?? ""}
                </p>
              </div>
              <ChevronRight
                size={18}
                strokeWidth={1.7}
                aria-hidden="true"
                className="text-muted group-hover:text-accent flex-none transition-colors"
              />
            </div>
            <span className="text-small flex items-center gap-2">
              <StatusDot status={gDot} />
              {gState === "connected"
                ? t("google.connected", { property: propertyLabel(google.property).name })
                : gState === "working"
                  ? t("google.working")
                  : gState === "problem"
                    ? t("google.problem")
                    : t("google.none")}
            </span>
            {gState === "connected" && google.dataThrough ? (
              <p className="text-muted text-small">
                {t("google.synced", {
                  date: format.dateTime(new Date(google.dataThrough), {
                    day: "numeric",
                    month: "long",
                  }),
                })}
              </p>
            ) : null}
          </Link>
        </li>
      </ul>
      <p className="text-muted text-small">{t("more")}</p>
    </>
  );
}
