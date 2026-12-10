// Analityka → one article (L.2): its numbers for the last 28 days, weeks
// since publication, the Search Console phrases that lead to it, where its
// readers come from and their cities.
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ExternalLink } from "lucide-react";
import {
  Breadcrumb,
  EmptyState,
  KpiStrip,
  PageHeader,
  PageSkeleton,
  Panel,
  TextLink,
  ui,
} from "@/components/ui.js";
import { Delta } from "@/components/app/results-chart.js";
import { AnalyticsChart } from "@/components/app/analytics-chart.js";
import {
  AnalyticsGate,
  BarList,
  Note,
  ChangeSub,
  analyticsHref,
  clock,
  numbers,
  pctDelta,
} from "@/components/app/analytics-ui.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { CHANNELS, KNOWN_EVENTS, getArticle, isAdoptedPost } from "@/lib/google/ga-analytics.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("analyticsArticle");

const UUID = /^[0-9a-f-]{36}$/;

export default async function AnalyticsArticlePage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-page grid w-full content-start gap-8">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Article params={params} />
      </Suspense>
    </div>
  );
}

async function Article({ params }) {
  const { id, articleId } = await params;
  if (!UUID.test(articleId)) notFound();
  const { scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const data = await getArticle(site, articleId);
  if (data.state === "ready" && !data.article) {
    if (!(await isAdoptedPost(site.id, articleId))) notFound();
    const ta = await getTranslations("Analytics.subpages.article");
    const t = await getTranslations("Analytics.subpages");
    return (
      <>
        <Breadcrumb
          label={ta("breadcrumb")}
          href={analyticsHref(site.id, "/articles")}
          parent={t("titles.articles")}
          current={ta("crumb")}
          className="-mb-4"
        />
        <EmptyState
          title={ta("adopted.title")}
          action={
            <TextLink href={`${analyticsHref(site.id)}?scope=site`}>{ta("adopted.link")}</TextLink>
          }
        >
          {ta("adopted.text")}
        </EmptyState>
      </>
    );
  }
  const gate = await AnalyticsGate({ site, data: { ...data, empty: false }, page: "articles" });
  if (gate) return gate;

  const t = await getTranslations("Analytics.subpages");
  const ta = await getTranslations("Analytics.subpages.article");
  const { num, pct, pos, longDay } = await numbers();
  const a = data.article;
  const c = pctDelta(a.change);
  const total = CHANNELS.reduce((n, g) => n + data.channels[g], 0);
  const events = data.events;
  const keyTotal = events.reduce((n, [, v]) => n + v, 0);
  const eventText = events
    .slice(0, 2)
    .map(([name, n]) => `${KNOWN_EVENTS.includes(name) ? t(`events.${name}`) : name} ${num(n)}`)
    .join(" · ");
  const actionsTotal = data.actions.total;
  const meta = [
    a.publishDay ? ta("published", { date: longDay(a.publishDay) }) : null,
    a.keyword ? ta("keyword", { keyword: a.keyword }) : null,
    a.groupName ? ta("group", { group: a.groupName }) : null,
  ].filter(Boolean);

  return (
    <>
      <Breadcrumb
        label={ta("breadcrumb")}
        href={analyticsHref(site.id, "/articles")}
        parent={t("titles.articles")}
        current={ta("crumb")}
        className="-mb-4"
      />
      <PageHeader
        title={a.title}
        sub={meta.join(" · ")}
        actions={
          <>
            <Link href={`/app/sites/${site.id}/articles/${a.id}`} className={ui.secondary}>
              {ta("open")}
            </Link>
            <a href={a.url} target="_blank" rel="noreferrer" className={ui.secondary}>
              {ta("view")}
              <ExternalLink size={14} strokeWidth={2} aria-hidden="true" />
            </a>
          </>
        }
      />

      <KpiStrip
        label={ta("kpiLabel")}
        items={[
          {
            key: "views",
            label: ta("kpi.views"),
            value: num(a.views),
            // Every cell is the last 28 days; the total since publication is
            // in the chart note only (F48).
            sub: (
              <ChangeSub
                c={c}
                vs={t("vs.28")}
                fallback={t("periodText.28")}
                noChange={t("noChange")}
              />
            ),
          },
          {
            key: "users",
            label: ta("kpi.users"),
            value: num(a.users),
            sub: t("periodText.28"),
          },
          {
            key: "time",
            label: ta("kpi.time"),
            value: a.users ? clock(a.perUser) : "—",
            sub: t("sitePerUser", { time: clock(data.sitePerUser) }),
          },
          {
            key: "conversions",
            label: ta("kpi.conversions"),
            value: num(keyTotal),
            sub: actionsTotal
              ? t("plusActions", { count: actionsTotal, n: num(actionsTotal) })
              : eventText || ta("kpi.conversionsNone"),
          },
        ]}
      />

      <section className="grid gap-2">
        {data.weeks.length ? (
          <AnalyticsChart mode="weekly" weeks={data.weeks} label={ta("chart")} />
        ) : null}
        <Note>
          {data.sinceViews != null ? `${ta("sinceTotal", { n: num(data.sinceViews) })} ` : null}
          {ta("chartNote")}
        </Note>
      </section>

      {/* Without Search Console the phrases are one line (S8): sources and
          cities share the row, the line sits under them. */}
      {data.gsc ? (
        <div className="grid gap-12 lg:grid-cols-[1.3fr_1fr] lg:gap-10">
          <Panel title={ta("phrases.title")} context={ta("phrases.context")}>
            {data.search?.queries?.length ? (
              <table className={`${ui.table} table-stack stack-grid`}>
                <thead>
                  <tr>
                    <th className={ui.th}>{ta("phrases.query")}</th>
                    <th className={`${ui.th} ${ui.num}`}>{ta("phrases.impressions")}</th>
                    <th className={`${ui.th} ${ui.num}`}>{ta("phrases.clicks")}</th>
                    <th className={`${ui.th} ${ui.num}`}>{ta("phrases.position")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.search.queries.map((q) => (
                    <tr key={q.query}>
                      <td className={`${ui.td} font-medium`} data-cell="main">
                        {q.query}
                      </td>
                      <td className={`${ui.td} ${ui.num}`} data-label={ta("phrases.impressions")}>
                        {num(q.impressions)}
                      </td>
                      <td className={`${ui.td} ${ui.num}`} data-label={ta("phrases.clicks")}>
                        {num(q.clicks)}
                      </td>
                      <td className={`${ui.td} ${ui.num}`} data-label={ta("phrases.position")}>
                        {pos(q.position)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-muted text-sm">{ta("phrases.empty")}</p>
            )}
          </Panel>
          <div className="grid content-start gap-10">
            <Panel title={ta("sources")} context={ta("last28")}>
              {total ? (
                <BarList
                  label={ta("sources")}
                  total={total}
                  items={CHANNELS.filter((g) => data.channels[g] > 0).map((g) => ({
                    key: g,
                    label: t(`channels.${g}`),
                    value: data.channels[g],
                    display: pct(data.channels[g] / total),
                  }))}
                />
              ) : (
                <p className="text-muted text-sm">{ta("noViews")}</p>
              )}
            </Panel>
            <Panel title={ta("cities")} context={ta("last28")}>
              {data.cities.cities.length ? (
                <ul className="grid gap-2 text-sm">
                  {data.cities.cities.slice(0, 5).map((x) => (
                    <li key={x.city} className="flex justify-between gap-3">
                      <span>{x.city}</span>
                      <span className="text-muted tabular-nums">
                        {pct(x.users / Math.max(1, data.cities.total))}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted text-sm">{ta("noViews")}</p>
              )}
            </Panel>
          </div>
        </div>
      ) : (
        <>
          <div className="grid gap-12 md:grid-cols-2 md:gap-10">
            <Panel title={ta("sources")} context={ta("last28")}>
              {total ? (
                <BarList
                  label={ta("sources")}
                  total={total}
                  items={CHANNELS.filter((g) => data.channels[g] > 0).map((g) => ({
                    key: g,
                    label: t(`channels.${g}`),
                    value: data.channels[g],
                    display: pct(data.channels[g] / total),
                  }))}
                />
              ) : (
                <p className="text-muted text-sm">{ta("noViews")}</p>
              )}
            </Panel>
            <Panel title={ta("cities")} context={ta("last28")}>
              {data.cities.cities.length ? (
                <ul className="grid gap-2 text-sm">
                  {data.cities.cities.slice(0, 5).map((x) => (
                    <li key={x.city} className="flex justify-between gap-3">
                      <span>{x.city}</span>
                      <span className="text-muted tabular-nums">
                        {pct(x.users / Math.max(1, data.cities.total))}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted text-sm">{ta("noViews")}</p>
              )}
            </Panel>
          </div>
          <p className="text-muted text-sm">
            {ta("phrases.noGsc")}{" "}
            <Link href={`/app/sites/${site.id}/connections/search-console`} className={ui.link}>
              {ta("phrases.connect")}
            </Link>
          </p>
        </>
      )}
    </>
  );
}
