// Wyniki (D165, step 17a): where the site stands in Google since the start
// of the subscription, from DataForSEO (no customer work): the numbers, the
// weekly chart of the phrases we track, the tracked phrases with their
// change, and what the site already shows for. Search Console clicks and
// impressions come in step 17b.
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { ArrowDown, ArrowUp } from "lucide-react";
import {
  Dash,
  EmptyState,
  KpiStrip,
  PageHeader,
  PageSkeleton,
  Panel,
  Pill,
  ui,
} from "@/components/ui.js";
import { ResultsChart } from "@/components/app/results-chart.js";
import { LiveRefresh } from "@/components/app/live-refresh.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite, siteHost } from "@/lib/sites.js";
import { getResults } from "@/lib/ranks/results.js";
import { CHECK_DEPTH } from "@/lib/ranks/constants.js";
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
  const short = (d) => format.dateTime(new Date(d), { day: "numeric", month: "short" });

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

  const { baseline, latest, firstCheck, latestCheck } = data;
  const sinceStart = (now, then) => {
    if (now == null || then == null) return null;
    const d = now - then;
    return d === 0
      ? t("kpi.sameAsStart")
      : t("kpi.vsStart", {
          start: num(then),
          delta: format.number(d, { signDisplay: "always", useGrouping: "always" }),
        });
  };
  const kpis = [
    latest && {
      key: "shows",
      label: t("kpi.shows"),
      value: num(latest.totalCount),
      sub: baseline !== latest ? sinceStart(latest.totalCount, baseline?.totalCount) : null,
    },
    latest && {
      key: "top10",
      label: t("kpi.top10"),
      value: num(latest.top10),
      sub: baseline !== latest ? sinceStart(latest.top10, baseline?.top10) : null,
    },
    latestCheck && {
      key: "tracked30",
      label: t("kpi.tracked30", { depth: CHECK_DEPTH }),
      value: num(latestCheck.top30),
      suffix: t("kpi.of", { total: num(latestCheck.total) }),
      sub:
        firstCheck && firstCheck.id !== latestCheck.id
          ? sinceStart(latestCheck.top30, firstCheck.top30)
          : null,
    },
    latestCheck && {
      key: "tracked10",
      label: t("kpi.tracked10"),
      value: num(latestCheck.top10),
      suffix: t("kpi.of", { total: num(latestCheck.total) }),
      sub:
        firstCheck && firstCheck.id !== latestCheck.id
          ? sinceStart(latestCheck.top10, firstCheck.top10)
          : null,
    },
  ].filter(Boolean);

  const points = data.checks.map((c) => ({
    at: c.at.toISOString(),
    dateText: short(c.at),
    top10: c.top10,
    top30: c.top30,
    tipText: t("chart.tip", { top10: c.top10, top30: c.top30, total: c.total, depth: CHECK_DEPTH }),
  }));
  const end = data.checks.at(-1);

  return (
    <>
      <LiveRefresh active={data.running} />
      {header}
      <KpiStrip items={kpis} label={t("kpi.label")} />

      <Panel
        title={t("chart.title")}
        context={latestCheck ? t("chart.context", { date: day(latestCheck.at) }) : null}
      >
        {points.length >= 2 ? (
          <>
            <ResultsChart
              points={points}
              startAt={data.start ? data.start.toISOString() : null}
              text={{
                top10: t("chart.legend10"),
                top30: t("chart.legend30", { depth: CHECK_DEPTH }),
                endTop10: t("chart.end10", { count: end.top10 }),
                endTop30: t("chart.end30", { count: end.top30, depth: CHECK_DEPTH }),
                start: t("chart.start"),
                hint: t("chart.hint"),
                summary: t("chart.summary", {
                  weeks: points.length,
                  top10: end.top10,
                  top30: end.top30,
                  depth: CHECK_DEPTH,
                }),
              }}
            />
            <details className="text-small">
              <summary className="text-muted cursor-pointer">{t("chart.asTable")}</summary>
              <table className={`${ui.table} mt-2 max-w-md`}>
                <thead>
                  <tr>
                    <th className={ui.th}>{t("chart.colDate")}</th>
                    <th className={ui.th}>{t("chart.legend10")}</th>
                    <th className={ui.th}>{t("chart.legend30", { depth: CHECK_DEPTH })}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.checks.map((c) => (
                    <tr key={c.id}>
                      <td className={ui.td}>{day(c.at)}</td>
                      <td className={`${ui.td} tabular-nums`}>{c.top10}</td>
                      <td className={`${ui.td} tabular-nums`}>{c.top30}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </>
        ) : (
          <p className="text-muted text-sm">
            {latestCheck
              ? t("chart.onlyFirst")
              : data.running
                ? t("chart.running")
                : t("chart.noCheck")}
          </p>
        )}
      </Panel>

      {data.phrases.length ? (
        <Panel title={t("phrases.title")} context={t("phrases.context", { depth: CHECK_DEPTH })}>
          <div className="overflow-x-auto">
            <table className={`${ui.table} table-stack min-w-[40rem]`}>
              <thead>
                <tr>
                  <th className={ui.th}>{t("phrases.colPhrase")}</th>
                  <th className={ui.th}>{t("phrases.colPosition")}</th>
                  <th className={ui.th}>{t("phrases.colStart")}</th>
                  <th className={ui.th}>{t("phrases.colWeek")}</th>
                  <th className={ui.th}>{t("phrases.colPage")}</th>
                </tr>
              </thead>
              <tbody>
                {data.phrases.map((p) => (
                  <tr key={p.queryKey}>
                    <td className={`${ui.td} min-w-56`} data-cell="main">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{p.keyword}</span>
                        {p.source === "money_page" ? (
                          <Pill tone="info">{t("phrases.moneyTag")}</Pill>
                        ) : null}
                      </span>
                    </td>
                    <td className={`${ui.td} tabular-nums`} data-label={t("phrases.colPosition")}>
                      {p.position != null ? (
                        p.position
                      ) : (
                        <span className="text-muted">
                          {t("phrases.outside", { depth: CHECK_DEPTH })}
                        </span>
                      )}
                    </td>
                    <td className={ui.td} data-label={t("phrases.colStart")}>
                      <Change change={p.sinceStart} t={t} />
                    </td>
                    <td className={ui.td} data-label={t("phrases.colWeek")}>
                      <Change change={p.sinceLast} t={t} />
                    </td>
                    <td className={`${ui.td} max-w-64 truncate`} data-label={t("phrases.colPage")}>
                      {p.url ? (
                        <a
                          href={p.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-muted hover:text-ink underline-offset-4 hover:underline"
                        >
                          {pathOf(p.url)}
                        </a>
                      ) : (
                        <Dash label={t("phrases.noPage")} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ) : null}

      {data.shows.length ? (
        <Panel
          title={t("shows.title")}
          context={t("shows.context", { date: day(latest.finishedAt ?? latest.createdAt) })}
        >
          <div className="overflow-x-auto">
            <table className={`${ui.table} table-stack min-w-[36rem]`}>
              <thead>
                <tr>
                  <th className={ui.th}>{t("phrases.colPhrase")}</th>
                  <th className={ui.th}>{t("phrases.colPosition")}</th>
                  <th className={ui.th}>{t("shows.colVolume")}</th>
                  <th className={ui.th}>{t("phrases.colPage")}</th>
                </tr>
              </thead>
              <tbody>
                {data.shows.map((r) => (
                  <tr key={r.queryKey}>
                    <td className={`${ui.td} min-w-56 font-medium`} data-cell="main">
                      {r.keyword}
                    </td>
                    <td className={`${ui.td} tabular-nums`} data-label={t("phrases.colPosition")}>
                      {r.position}
                    </td>
                    <td className={`${ui.td} tabular-nums`} data-label={t("shows.colVolume")}>
                      {r.volume != null ? num(r.volume) : <Dash />}
                    </td>
                    <td className={`${ui.td} max-w-64 truncate`} data-label={t("phrases.colPage")}>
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
        </Panel>
      ) : latest ? (
        <Panel title={t("shows.title")}>
          <p className="text-muted text-sm">{t("shows.none")}</p>
        </Panel>
      ) : null}

      <p className="text-muted text-small max-w-[46rem] leading-relaxed">
        {t("howMeasured", { depth: CHECK_DEPTH })}
      </p>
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

function Change({ change, t }) {
  switch (change.kind) {
    case "up":
      return (
        <span className="text-ok inline-flex items-center gap-1 tabular-nums">
          <ArrowUp size={14} aria-hidden="true" />
          {t("change.up", { count: change.places })}
        </span>
      );
    case "down":
      return (
        <span className="text-ink inline-flex items-center gap-1 tabular-nums">
          <ArrowDown size={14} aria-hidden="true" />
          {t("change.down", { count: change.places })}
        </span>
      );
    case "same":
      return <span className="text-muted">{t("change.same")}</span>;
    case "new":
      return <span className="text-ok">{t("change.new")}</span>;
    case "lost":
      return <span className="text-ink">{t("change.lost")}</span>;
    default:
      return <Dash label={t("change.none")} />;
  }
}
