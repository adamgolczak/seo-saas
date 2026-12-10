// Analityka → Podsumowanie (L.2, D179, D180): the period switch over the
// KPI strip and the views chart, what changed in the last 28 days, where
// readers come from, the articles' share of the site's traffic and the most
// read articles. Step 18 (D181): the whole site or our articles (switch);
// the whole site before our first article. Without GA4 the connect page
// (AnalyticsGate).
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Dash, KpiStrip, PageSkeleton, Panel, TextLink, ui } from "@/components/ui.js";
import { Delta } from "@/components/app/results-chart.js";
import { AnalyticsChart } from "@/components/app/analytics-chart.js";
import {
  AnalyticsGate,
  AnalyticsHeader,
  ArticleTitle,
  BarList,
  ChangeCell,
  ChangeSub,
  Note,
  Position,
  Sparkline,
  analyticsHref,
  askedScope,
  clock,
  numbers,
  pctDelta,
  periodText,
  scoped,
  vsText,
} from "@/components/app/analytics-ui.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { CHANNELS, changePct, getOverview, share } from "@/lib/google/ga-analytics.js";
import { pageTitle } from "@/lib/page-title.js";
import { nextPublication, siteTopics } from "@/lib/overview.js";

const CHANGE_GRID = { 1: "md:max-w-[28rem]", 2: "md:grid-cols-2", 3: "md:grid-cols-3" };

export const generateMetadata = pageTitle("analytics");

export default async function AnalyticsPage({ params, searchParams }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-page grid w-full content-start gap-8">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Overview params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Overview({ params, searchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const { scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const data = await getOverview(site, sp?.period, await askedScope(sp));
  const gate = await AnalyticsGate({ site, data, page: "overview" });
  if (gate) return gate;

  const isSite = data.scope === "site";
  const t = scoped(await getTranslations("Analytics.subpages"), data.scope);
  const to = scoped(await getTranslations("Analytics.subpages.overview"), data.scope);
  const { num, pct, pos } = await numbers();
  const { period, kpis } = data;
  const vs = await vsText(period);
  const when = await periodText(period);
  const delta = (now, before) => {
    const c = pctDelta(changePct(now, before));
    if (c?.flat) return <span>{t("noChange")}</span>;
    return c ? <Delta c={c} /> : null;
  };
  const sub = (d, text) => (
    <span className="inline-flex flex-wrap items-center gap-x-1.5">
      {d}
      <span>{text}</span>
    </span>
  );
  // One plain line on top (step 20): the main change and what comes next,
  // from real numbers and the calendar only.
  const next = nextPublication(await siteTopics(site.id));
  const fmt = await getFormatter();
  const change = period.prev ? changePct(kpis.views, kpis.prevViews) : null;
  const top = change >= 5 ? data.growing[0] : change <= -5 ? data.losing[0] : null;
  const contextLine = [
    change == null
      ? null
      : to(change >= 5 ? "context.up" : change <= -5 ? "context.down" : "context.flat", {
          period: period.key,
          pct: Math.abs(change),
          top: top?.title ?? "",
          hasTop: top ? "yes" : "no",
        }),
    next
      ? to("context.next", {
          title: next.title,
          date: fmt.dateTime(next.at, { day: "numeric", month: "long", timeZone: site.timezone }),
        })
      : null,
  ]
    .filter(Boolean)
    .join(" ");
  const totalChannels = CHANNELS.reduce((n, g) => n + data.channels[g], 0);
  const siteShare = data.share ? share(data.share.ours, data.share.site) : null;
  const ratio =
    data.share?.sitePerUser > 0 ? data.share.oursPerUser / data.share.sitePerUser : null;

  const changeCols = [
    {
      key: "growing",
      title: to("changes.growing"),
      rows: data.growing,
      value: (m) => <Delta c={pctDelta(m.change)} />,
    },
    {
      key: "losing",
      title: to("changes.losing"),
      rows: data.losing,
      value: (m) => <Delta c={pctDelta(m.change)} />,
      note: to("changes.losingNote", { min: 50 }),
    },
    {
      key: "leading",
      title: to("changes.leading"),
      rows: data.leading,
      value: (m) => <span className="tabular-nums">{num(m.count)}</span>,
      note: to("changes.leadingNote"),
    },
  ].filter((col) => col.rows.length);

  return (
    <>
      <AnalyticsHeader site={site} data={data} page="overview" />
      {contextLine ? <p className="max-w-[70ch] text-base leading-normal">{contextLine}</p> : null}

      <section className="grid gap-6" aria-label={to("periodLabel")}>
        <KpiStrip
          label={to("kpiLabel")}
          items={[
            {
              key: "views",
              label: to("kpi.views"),
              value: num(kpis.views),
              sub: (
                <ChangeSub
                  c={pctDelta(changePct(kpis.views, kpis.prevViews))}
                  vs={vs}
                  fallback={when}
                  noChange={t("noChange")}
                />
              ),
            },
            {
              key: "users",
              label: to("kpi.users"),
              value: num(kpis.users),
              sub: (
                <ChangeSub
                  c={pctDelta(changePct(kpis.users, kpis.prevUsers))}
                  vs={vs}
                  fallback={when}
                  noChange={t("noChange")}
                />
              ),
            },
            {
              key: "time",
              label: to("kpi.time"),
              value: clock(kpis.perUser),
              sub: isSite ? when : t("sitePerUser", { time: clock(kpis.sitePerUser) }),
            },
            {
              key: "conversions",
              label: to("kpi.conversions"),
              value: num(kpis.conversions),
              href: analyticsHref(site.id, "/conversions"),
              sub: kpis.actions
                ? t("plusActions", { count: kpis.actions, n: num(kpis.actions) })
                : to("kpi.conversionsNote"),
            },
          ]}
        />
        <AnalyticsChart
          mode={data.chart.kind}
          days={data.chart.days}
          published={data.chart.published}
          weeks={data.chart.weeks}
          label={to(`chart.${period.key}`)}
          scope={data.scope}
        />
        <Note>
          {to(`${isSite && !data.count ? "chartNoteBefore" : "chartNote"}.${period.key}`)}
          {data.chart.cut ? ` ${to("chartCut")}` : null}
        </Note>
      </section>

      {/* Only the lists with something in them (S10); none, no section. */}
      {changeCols.length ? (
        <Panel id="changes" title={to("changes.title")} context={to("changes.context")}>
          <div className={`grid gap-8 ${CHANGE_GRID[changeCols.length]}`}>
            {changeCols.map((col) => (
              <div key={col.key} className="grid content-start gap-3">
                <MoveList title={col.title} rows={col.rows} site={site} value={col.value} />
                {col.note ? <Note>{col.note}</Note> : null}
              </div>
            ))}
          </div>
        </Panel>
      ) : null}

      {/* Before the first article there is no share to show (S9): the
          sources list stands alone. */}
      <div
        className={
          data.share
            ? "grid gap-12 lg:grid-cols-[1.4fr_1fr] lg:gap-10"
            : "grid gap-12 lg:grid-cols-[1.4fr_1fr]"
        }
      >
        <Panel
          id="sources"
          title={to("sources.title")}
          context={when}
          actions={
            <TextLink href={analyticsHref(site.id, "/sources")}>{to("sources.more")}</TextLink>
          }
        >
          {totalChannels ? (
            <BarList
              label={to("sources.title")}
              total={totalChannels}
              items={CHANNELS.filter((g) => data.channels[g] > 0).map((g) => ({
                key: g,
                label: t(`channels.${g}`),
                note: g === "search" || g === "ai" ? t(`channelNotes.${g}`) : null,
                value: data.channels[g],
                display: pct(data.channels[g] / totalChannels),
              }))}
            />
          ) : (
            <p className="text-muted text-sm">{to("sources.empty")}</p>
          )}
        </Panel>
        {data.share ? (
          <Panel id="share" title={to("share.title")} context={when}>
            {siteShare == null ? (
              <p className="text-muted text-sm">{to("share.empty")}</p>
            ) : (
              <div className="grid gap-3">
                <span className="text-[1.75rem] leading-tight font-semibold tabular-nums">
                  {pct(siteShare)}
                </span>
                <div
                  role="img"
                  aria-label={to("share.bar", {
                    ours: pct(siteShare),
                    rest: pct(1 - siteShare),
                  })}
                  className="bg-ground flex h-2.5 overflow-hidden rounded-full"
                >
                  <span
                    className="bg-accent block h-full"
                    style={{ width: `${Math.min(100, siteShare * 100)}%` }}
                  />
                </div>
                <p className="text-muted text-small leading-relaxed">
                  {to("share.text", { ours: num(data.share.ours), site: num(data.share.site) })}{" "}
                  {ratio != null && ratio >= 1.2 ? to("share.longer", { ratio: pos(ratio) }) : null}
                </p>
              </div>
            )}
          </Panel>
        ) : null}
      </div>

      <Panel
        id="top"
        title={to("top.title")}
        context={isSite ? when : to("top.context", { period: when, weeks: 12 })}
        actions={
          data.count ? (
            <TextLink href={analyticsHref(site.id, "/articles")}>
              {to("top.all", { count: data.count })}
            </TextLink>
          ) : null
        }
      >
        <div className="relative overflow-x-auto">
          <table className={`${ui.table} table-stack stack-grid min-w-[54rem]`}>
            <thead>
              <tr>
                <th className={ui.th}>{to("col.article")}</th>
                {isSite ? null : <th className={ui.th}>{to("col.weeks", { count: 12 })}</th>}
                <th className={`${ui.th} ${ui.num}`}>{to("col.views")}</th>
                {period.prev ? <th className={`${ui.th} ${ui.num}`}>{to("col.change")}</th> : null}
                <th className={`${ui.th} ${ui.num}`}>{to("col.time")}</th>
                {isSite ? null : <th className={`${ui.th} ${ui.num}`}>{to("col.position")}</th>}
                <th className={`${ui.th} ${ui.num}`}>{to("col.conversions")}</th>
              </tr>
            </thead>
            <tbody>
              {data.top.map((a) => (
                <tr key={a.id}>
                  <td className={`${ui.td} max-w-[22rem]`} data-cell="main">
                    <ArticleTitle
                      siteId={site.id}
                      article={a}
                      sub={
                        isSite
                          ? to("top.ours")
                          : [a.keyword, a.groupName].filter(Boolean).join(" · ")
                      }
                    />
                  </td>
                  {isSite ? null : (
                    <td className={ui.td} data-label={to("col.weeks", { count: 12 })}>
                      <Sparkline values={a.spark} />
                    </td>
                  )}
                  <td className={`${ui.td} ${ui.num} font-medium`} data-label={to("col.views")}>
                    {num(a.views)}
                  </td>
                  {period.prev ? (
                    <td className={`${ui.td} ${ui.num}`} data-label={to("col.change")}>
                      <ChangeCell row={a} />
                    </td>
                  ) : null}
                  <td className={`${ui.td} ${ui.num}`} data-label={to("col.time")}>
                    {a.users ? clock(a.perUser) : <Dash />}
                  </td>
                  {isSite ? null : (
                    <td className={`${ui.td} ${ui.num}`} data-label={to("col.position")}>
                      <Position now={a.position} before={a.prevPosition} pos={pos} />
                    </td>
                  )}
                  <td className={`${ui.td} ${ui.num}`} data-label={to("col.conversions")}>
                    {a.conversions ? num(a.conversions) : <span className="text-muted">0</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Note>{to("howCounted")}</Note>
    </>
  );
}

function MoveList({ title, rows, site, value, empty }) {
  return (
    <div className="grid content-start gap-3">
      <h3 className="text-muted text-sm font-medium">{title}</h3>
      {rows.length ? (
        <ol className="grid gap-2.5">
          {rows.map((m) => (
            <li key={m.id} className="flex items-baseline justify-between gap-3 text-sm">
              <ArticleTitle siteId={site.id} article={m} />
              <span className="flex-none">{value(m)}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-muted text-small">{empty}</p>
      )}
    </div>
  );
}
