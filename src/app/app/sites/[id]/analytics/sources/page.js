// Analityka → Źródła ruchu (L.2): shares by channel, channels week by
// week, the concrete sources, the articles AI assistants send people to,
// and campaigns (UTM) of visits that started on an article.
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Dash, KpiStrip, PageSkeleton, Panel, ui } from "@/components/ui.js";
import { Delta } from "@/components/app/results-chart.js";
import {
  AnalyticsGate,
  AnalyticsHeader,
  ChangeSub,
  ArticleTitle,
  BarList,
  ChannelChart,
  Note,
  askedScope,
  clock,
  numbers,
  pctDelta,
  pointsDelta,
  periodText,
  scoped,
  vsText,
} from "@/components/app/analytics-ui.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { CHANNELS, changePct, getSources, share, sourceLabel } from "@/lib/google/ga-analytics.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("analyticsSources");

const SOURCE_ROWS = 15;

export default async function SourcesPage({ params, searchParams }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-page grid w-full content-start gap-8">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Sources params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Sources({ params, searchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const { scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const data = await getSources(site, sp?.period, await askedScope(sp));
  const gate = await AnalyticsGate({ site, data, page: "sources" });
  if (gate) return gate;

  const t = scoped(await getTranslations("Analytics.subpages"), data.scope);
  const ts = scoped(await getTranslations("Analytics.subpages.sources"), data.scope);
  const { num, pct } = await numbers();
  const { period, channels, prevChannels, total } = data;
  const vs = await vsText(period);
  const when = await periodText(period);
  // The tiles show shares, so their change is in points of the share, not
  // the change of views ("64% ↓3%" read as a 3-point drop, F5).
  const prevTotal = prevChannels ? CHANNELS.reduce((a, g) => a + (prevChannels[g] ?? 0), 0) : 0;
  const points = (n) => t("points", { n });
  const shareDelta = (g) =>
    prevChannels && prevTotal
      ? pointsDelta(share(channels[g], total) ?? 0, share(prevChannels[g], prevTotal) ?? 0, points)
      : null;
  const change = (g) => {
    if (!prevChannels) return null;
    if (!prevChannels[g] && channels[g])
      return <span className="text-muted">{t("newSource")}</span>;
    const c = shareDelta(g);
    if (c?.flat) return <span>{t("noChange")}</span>;
    return c ? <Delta c={c} /> : null;
  };
  const sub = (d, text) => (
    <span className="inline-flex flex-wrap items-center gap-x-1.5">
      {d}
      {text ? <span>{text}</span> : null}
    </span>
  );
  const aiNames = [...new Set(data.ai.flatMap((a) => a.names))].slice(0, 3).join(", ");
  const topSocial = data.sources.find((s) => s.channel === "social");
  const topReferral = data.sources.find((s) => s.channel === "referral");
  const rest = channels.direct + channels.referral + channels.other;
  const shown = data.sources.slice(0, SOURCE_ROWS);
  const lineGroups = ["search", "direct", "social", "ai", "referral"].filter((g) =>
    data.weeks.some((w) => w[g] > 0),
  );

  return (
    <>
      <AnalyticsHeader site={site} data={data} page="sources" />
      <KpiStrip
        label={ts("kpiLabel")}
        items={[
          {
            key: "search",
            label: ts("kpi.search"),
            value: pct(share(channels.search, total) ?? 0),
            sub: (
              <ChangeSub
                c={shareDelta("search")}
                vs={vs}
                fallback={when}
                noChange={t("noChange")}
              />
            ),
          },
          {
            key: "ai",
            label: ts("kpi.ai"),
            value: pct(share(channels.ai, total) ?? 0),
            sub: sub(change("ai"), aiNames || ts("kpi.aiNone")),
          },
          {
            key: "social",
            label: ts("kpi.social"),
            value: pct(share(channels.social, total) ?? 0),
            sub: sub(
              change("social"),
              topSocial ? ts("kpi.mostly", { source: sourceLabel(topSocial.source) }) : null,
            ),
          },
          {
            key: "rest",
            label: ts("kpi.rest"),
            value: pct(share(rest, total) ?? 0),
            sub: topReferral
              ? ts("kpi.referral", {
                  n: num(topReferral.views),
                  source: sourceLabel(topReferral.source),
                })
              : ts("kpi.restNote"),
          },
        ]}
      />

      <div className="grid gap-12 lg:grid-cols-2 lg:gap-10">
        <Panel id="channels" title={ts("channels")} context={ts("channelsContext")}>
          {total ? (
            <BarList
              label={ts("channels")}
              items={CHANNELS.filter((g) => channels[g] > 0).map((g) => ({
                key: g,
                label: t(`channels.${g}`),
                note: g === "search" || g === "ai" ? t(`channelNotes.${g}`) : null,
                value: channels[g],
                display: num(channels[g]),
              }))}
            />
          ) : (
            <p className="text-muted text-sm">{ts("empty")}</p>
          )}
        </Panel>
        {/* The range and which week the numbers are, next to the title: the
            left panel counts the whole period (F4). */}
        <Panel
          id="over-time"
          title={ts("overTime")}
          context={ts("overTimeContext", { weeks: data.weeks.filter((w) => !w.partial).length })}
        >
          {lineGroups.length && data.weeks.length > 1 ? (
            <ChannelChart weeks={data.weeks} groups={lineGroups} />
          ) : (
            <p className="text-muted text-sm">{ts("overTimeEmpty")}</p>
          )}
        </Panel>
      </div>

      <Panel id="sources" title={ts("table.title")} context={when}>
        {shown.length ? (
          <div className="relative overflow-x-auto">
            <table className={`${ui.table} table-stack stack-grid min-w-[48rem]`}>
              <thead>
                <tr>
                  <th className={ui.th}>{ts("table.source")}</th>
                  <th className={ui.th}>{ts("table.channel")}</th>
                  <th className={`${ui.th} ${ui.num}`}>{ts("table.views")}</th>
                  <th className={`${ui.th} ${ui.num}`}>{ts("table.share")}</th>
                  {period.prev ? (
                    <th className={`${ui.th} ${ui.num}`}>{ts("table.change")}</th>
                  ) : null}
                  <th className={`${ui.th} ${ui.num}`}>{ts("table.time")}</th>
                  <th className={`${ui.th} ${ui.num}`}>{ts("table.conversions")}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((s) => {
                  const c = pctDelta(changePct(s.views, s.prevViews));
                  return (
                    <tr key={s.source}>
                      <td className={`${ui.td} font-medium`} data-cell="main">
                        {sourceName(s.source, ts)}
                      </td>
                      <td className={ui.td} data-label={ts("table.channel")}>
                        {t(`channels.${s.channel}`)}
                      </td>
                      <td className={`${ui.td} ${ui.num}`} data-label={ts("table.views")}>
                        {num(s.views)}
                      </td>
                      <td className={`${ui.td} ${ui.num}`} data-label={ts("table.share")}>
                        {pct(share(s.views, total) ?? 0)}
                      </td>
                      {period.prev ? (
                        <td className={`${ui.td} ${ui.num}`} data-label={ts("table.change")}>
                          {s.prevViews === 0 ? (
                            <span className="text-muted">{t("newSource")}</span>
                          ) : c && !c.flat ? (
                            <Delta c={c} />
                          ) : (
                            <Dash />
                          )}
                        </td>
                      ) : null}
                      <td className={`${ui.td} ${ui.num}`} data-label={ts("table.time")}>
                        {s.users ? clock(s.seconds / s.users) : <Dash />}
                      </td>
                      <td className={`${ui.td} ${ui.num}`} data-label={ts("table.conversions")}>
                        {s.keyEvents ? num(s.keyEvents) : <span className="text-muted">0</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-muted text-sm">{ts("empty")}</p>
        )}
        {data.sources.length > SOURCE_ROWS ? (
          <Note>{ts("table.more", { count: data.sources.length - SOURCE_ROWS })}</Note>
        ) : null}
      </Panel>

      <Panel id="ai" title={ts("ai.title")} context={ts("ai.context")}>
        {data.ai.length ? (
          <table className={`${ui.table} table-stack stack-grid`}>
            <thead>
              <tr>
                <th className={ui.th}>{ts("ai.article")}</th>
                <th className={`${ui.th} ${ui.num}`}>{ts("ai.views")}</th>
                <th className={ui.th}>{ts("ai.assistant")}</th>
              </tr>
            </thead>
            <tbody>
              {data.ai.slice(0, 10).map((a) => (
                <tr key={a.id}>
                  <td className={`${ui.td} max-w-[26rem]`} data-cell="main">
                    <ArticleTitle siteId={site.id} article={a} />
                  </td>
                  <td className={`${ui.td} ${ui.num}`} data-label={ts("ai.views")}>
                    {num(a.views)}
                  </td>
                  <td className={ui.td} data-label={ts("ai.assistant")}>
                    {a.names.join(", ")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-muted text-sm">{ts("ai.empty")}</p>
        )}
      </Panel>

      <Panel id="campaigns" title={ts("campaigns.title")} context={ts("campaigns.context")}>
        {data.campaigns.length ? (
          <table className={`${ui.table} table-stack stack-grid`}>
            <thead>
              <tr>
                <th className={ui.th}>{ts("campaigns.name")}</th>
                <th className={ui.th}>{ts("campaigns.source")}</th>
                <th className={`${ui.th} ${ui.num}`}>{ts("campaigns.sessions")}</th>
                <th className={`${ui.th} ${ui.num}`}>{ts("campaigns.conversions")}</th>
              </tr>
            </thead>
            <tbody>
              {data.campaigns.slice(0, 15).map((c) => (
                <tr key={`${c.name}|${c.source}`}>
                  <td className={`${ui.td} font-medium`} data-cell="main">
                    {c.name}
                  </td>
                  <td className={ui.td} data-label={ts("campaigns.source")}>
                    {sourceName(c.source, ts)}
                  </td>
                  <td className={`${ui.td} ${ui.num}`} data-label={ts("campaigns.sessions")}>
                    {num(c.sessions)}
                  </td>
                  <td className={`${ui.td} ${ui.num}`} data-label={ts("campaigns.conversions")}>
                    {c.keyEvents ? num(c.keyEvents) : <span className="text-muted">0</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-muted text-sm">{ts("campaigns.empty")}</p>
        )}
      </Panel>

      <Note>{ts("howCounted")}</Note>
    </>
  );
}

/** GA4's "(direct)" and "(not set)" in words. */
function sourceName(source, ts) {
  if (source === "(direct)") return ts("direct");
  if (source === "(not set)" || !source) return ts("unknown");
  return sourceLabel(source);
}
