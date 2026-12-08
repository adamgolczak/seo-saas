// "Połączenia" → "Przegląd połączeń" (D81): one card per connector with
// its dot, state and last check-in. Only WordPress exists today; more
// connectors (PrestaShop, Google Search Console) get a card here later.
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { ChevronRight, Globe } from "lucide-react";
import { PageHeader, PageSkeleton, StatusDot } from "@/components/ui.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite, siteHost } from "@/lib/sites.js";

export default async function ConnectionsPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-form grid w-full content-start gap-5">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Connections params={params} />
      </Suspense>
    </div>
  );
}

const DOT = { connected: "ok", stale: "check", disconnected: "bad", pending: "empty" };

async function Connections({ params }) {
  const { id } = await params;
  const { customerId, scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const t = await getTranslations("Connections");
  const ts = await getTranslations("Sites");
  const format = await getFormatter();
  const status = site.connectionStatus in DOT ? site.connectionStatus : "pending";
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
            className="border-line bg-surface hover:border-accent/50 group grid h-full gap-3 rounded-lg border p-4 transition-colors"
          >
            <div className="flex items-center gap-3">
              <span className="bg-ground text-muted grid size-9 flex-none place-items-center rounded-md">
                <Globe size={18} strokeWidth={1.7} aria-hidden="true" />
              </span>
              <div className="grid min-w-0 flex-1 gap-0.5">
                <p className="panel-title">{t("wordpress.name")}</p>
                <p className="text-muted truncate text-[0.8125rem]">
                  {siteHost(site.url) || site.name}
                </p>
              </div>
              <ChevronRight
                size={18}
                strokeWidth={1.7}
                aria-hidden="true"
                className="text-muted group-hover:text-accent flex-none transition-colors"
              />
            </div>
            <p className="flex items-center gap-2 text-sm">
              <StatusDot status={DOT[status]} />
              <span className="font-medium">{ts(`status.${status}`)}</span>
            </p>
            <p className="text-muted text-[0.8125rem]">
              {status === "pending"
                ? t("wordpress.pending")
                : t("wordpress.lastCheckin", { when: lastCheckin })}
            </p>
          </Link>
        </li>
      </ul>
      <p className="text-muted text-[0.8125rem]">{t("more")}</p>
    </>
  );
}
