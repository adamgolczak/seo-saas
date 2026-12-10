// "Połączenia" → "Przegląd połączeń" (D81): one card per connector with
// its dot, state and last check-in: WordPress, Google Search Console (17b,
// D170) and Google Analytics (L.1, each with its own page); more
// connectors (PrestaShop) get a card here later.
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { BarChart3, ChevronRight, Globe, LineChart } from "lucide-react";
import { PageHeader, PageSkeleton, StatusDot } from "@/components/ui.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite, siteHost } from "@/lib/sites.js";
import { pageTitle } from "@/lib/page-title.js";
import { getConnection } from "@/lib/google/connection.js";
import { getGaConnection } from "@/lib/google/ga.js";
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
  const { scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const t = await getTranslations("Connections");
  const format = await getFormatter();
  const status = ["connected", "stale", "disconnected"].includes(site.connectionStatus)
    ? site.connectionStatus
    : "pending";
  const [google, ga] = await Promise.all([getConnection(site.id), getGaConnection(site.id)]);
  const lastCheckin = site.lastCheckinAt
    ? format.dateTime(site.lastCheckinAt, { dateStyle: "medium", timeStyle: "short" })
    : t("never");
  const synced = (d) =>
    d
      ? t("google.synced", {
          date: format.dateTime(new Date(d), { day: "numeric", month: "long" }),
        })
      : null;

  const gState = googleState(google?.status, {
    working: ["locating", "verifying"],
    problem: ["failed", "reconnect"],
  });
  const aState =
    ga?.status === "choose"
      ? "choose"
      : googleState(ga?.status, {
          working: ["authorizing", "locating"],
          problem: ["failed", "reconnect"],
        });
  const base = `/app/sites/${site.id}/connections`;

  return (
    <>
      <PageHeader title={t("title")} sub={t("sub")} />
      <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Card
          href={`${base}/wordpress`}
          icon={Globe}
          name={t("wordpress.name")}
          who={siteHost(site.url) || site.name}
          // One pattern on all three cards: dot, then the state (F27).
          state={
            <StateLine
              state={
                status === "connected" ? "connected" : status === "pending" ? "none" : "problem"
              }
              text={t(`wordpress.state.${status}`)}
            />
          }
          note={
            status === "pending"
              ? t("wordpress.pending")
              : t("wordpress.lastCheckin", { when: lastCheckin })
          }
        />
        <Card
          href={`${base}/search-console`}
          icon={LineChart}
          name={t("google.name")}
          who={google?.googleEmail}
          state={
            <StateLine
              state={gState}
              text={
                gState === "connected"
                  ? t("google.connected", {
                      // The host, as the Google Analytics card shows it (S20).
                      property: propertyLabel(google.property)
                        .name.replace(/^https?:\/\//i, "")
                        .replace(/\/$/, ""),
                    })
                  : t(`google.${gState}`)
              }
            />
          }
          // Not connected yet: what it gives, not just "Nie połączone" (F49).
          note={
            gState === "connected"
              ? synced(google.dataThrough)
              : gState === "none"
                ? t("google.noneNote")
                : null
          }
        />
        <Card
          href={`${base}/analytics`}
          icon={BarChart3}
          name={t("ga.name")}
          who={ga?.googleEmail}
          state={
            <StateLine
              state={aState === "choose" ? "problem" : aState}
              text={
                aState === "connected"
                  ? t("ga.connected", { property: ga.propertyName ?? ga.property })
                  : t(`ga.${aState}`)
              }
            />
          }
          note={
            aState === "connected"
              ? synced(ga.dataThrough)
              : aState === "none"
                ? t("ga.noneNote")
                : null
          }
        />
      </ul>
      <p className="text-muted text-small">{t("more")}</p>
    </>
  );
}

function googleState(status, { working, problem }) {
  if (status === "connected") return "connected";
  if (working.includes(status)) return "working";
  if (problem.includes(status)) return "problem";
  return "none";
}

const STATE_DOT = { connected: "ok", working: "progress", problem: "check", none: "empty" };

function StateLine({ state, text }) {
  return (
    <span className="text-small flex items-center gap-2">
      <StatusDot status={STATE_DOT[state]} />
      {text}
    </span>
  );
}

function Card({ href, icon: Icon, name, who, state, note }) {
  return (
    <li>
      <Link
        href={href}
        className="border-line bg-surface hover:border-accent/50 group grid h-full content-start gap-3 rounded-xl border p-4 transition-colors"
      >
        <div className="flex items-center gap-3">
          <span className="bg-ground text-muted grid size-9 flex-none place-items-center rounded-md">
            <Icon size={18} strokeWidth={1.7} aria-hidden="true" />
          </span>
          <div className="grid min-w-0 flex-1 gap-0.5">
            <p className="panel-title">{name}</p>
            <p className="text-muted text-small truncate">{who ?? ""}</p>
          </div>
          <ChevronRight
            size={18}
            strokeWidth={1.7}
            aria-hidden="true"
            className="text-muted group-hover:text-accent flex-none transition-colors"
          />
        </div>
        {state}
        {note ? <p className="text-muted text-small">{note}</p> : null}
      </Link>
    </li>
  );
}
