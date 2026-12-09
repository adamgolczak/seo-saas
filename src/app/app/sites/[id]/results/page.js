// Wyniki (D165, D168): where the site stands in Google. Search Console is
// the main source and joins in step 17b (clicks, impressions, positions,
// "Połącz z Google"). Until then, and for sites without it, the page shows
// the DataForSEO snapshots: the start and the newest (monthly), and the
// phrases the site already shows for. No customer work needed.
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import {
  Dash,
  EmptyState,
  KpiStrip,
  PageHeader,
  PageSkeleton,
  Panel,
  ui,
} from "@/components/ui.js";
import { LiveRefresh } from "@/components/app/live-refresh.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite, siteHost } from "@/lib/sites.js";
import { getResults, startText, vsStart } from "@/lib/ranks/results.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("results");

export default async function ResultsPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-page grid w-full content-start gap-8">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Results params={params} />
      </Suspense>
    </div>
  );
}

async function Results({ params }) {
  const { id } = await params;
  const { scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const t = await getTranslations("Results");
  const format = await getFormatter();
  const data = await getResults(site);
  const num = (v) => format.number(v ?? 0, { useGrouping: "always" });
  const day = (d) =>
    format.dateTime(new Date(d), { day: "numeric", month: "long", year: "numeric" });

  const header = (
    <PageHeader
      title={t("title")}
      eyebrow={siteHost(site.url) || site.name}
      sub={data.start ? t("leadSince", { date: day(data.start) }) : t("lead")}
    />
  );

  if (data.empty) {
    return (
      <>
        <LiveRefresh active={data.running} />
        {header}
        <EmptyState title={data.running ? t("empty.runningTitle") : t("empty.waitingTitle")}>
          {data.running ? t("empty.running") : t("empty.waiting")}
        </EmptyState>
      </>
    );
  }

  const { baseline, latest } = data;
  const kpis = ["totalCount", "top10", "top3"]
    .map((field) => [field, vsStart(data, field)])
    .filter(([, v]) => v)
    .map(([field, v]) => ({
      key: field,
      label: t(`kpi.${field}`),
      value: num(v.now),
      sub: startText(v, t, format),
    }));
  const measured = (s) => day(s.finishedAt ?? s.createdAt);

  return (
    <>
      <LiveRefresh active={data.running} />
      {header}
      <div className="grid gap-2">
        <KpiStrip items={kpis} label={t("kpi.label")} />
        <p className="text-muted text-small">
          {baseline.id === latest.id
            ? t("kpi.onlyStart", { date: measured(latest) })
            : t("kpi.dates", { start: measured(baseline), date: measured(latest) })}
        </p>
      </div>

      <Panel title={t("shows.title")} context={t("shows.context", { date: measured(latest) })}>
        {data.shows.length ? (
          <div className="overflow-x-auto">
            <table className={`${ui.table} table-stack min-w-[36rem]`}>
              <thead>
                <tr>
                  <th className={ui.th}>{t("shows.colPhrase")}</th>
                  <th className={ui.th}>{t("shows.colPosition")}</th>
                  <th className={ui.th}>{t("shows.colVolume")}</th>
                  <th className={ui.th}>{t("shows.colPage")}</th>
                </tr>
              </thead>
              <tbody>
                {data.shows.map((r) => (
                  <tr key={r.queryKey}>
                    <td className={`${ui.td} min-w-56 font-medium`} data-cell="main">
                      {r.keyword}
                    </td>
                    <td className={`${ui.td} tabular-nums`} data-label={t("shows.colPosition")}>
                      {r.position}
                    </td>
                    <td className={`${ui.td} tabular-nums`} data-label={t("shows.colVolume")}>
                      {r.volume != null ? num(r.volume) : <Dash />}
                    </td>
                    <td className={`${ui.td} max-w-64 truncate`} data-label={t("shows.colPage")}>
                      {r.url ? (
                        <a
                          href={r.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-muted hover:text-ink underline-offset-4 hover:underline"
                        >
                          {pathOf(r.url)}
                        </a>
                      ) : (
                        <Dash />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-muted text-sm">{t("shows.none")}</p>
        )}
      </Panel>

      <p className="text-muted text-small max-w-[46rem] leading-relaxed">{t("howMeasured")}</p>
    </>
  );
}

function pathOf(url) {
  try {
    const u = new URL(url);
    return decodeURI(u.pathname) || "/";
  } catch {
    return url;
  }
}
