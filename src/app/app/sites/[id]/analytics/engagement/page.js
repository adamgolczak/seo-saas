// Analityka → Zaangażowanie (L.2, D180): reading time, "Do końca" (users
// who scrolled to 90%, the only depth GA4 sends), pages per visit and
// visits without engagement for visits that started on an article, the
// pages people open next, and the links they click.
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { KpiStrip, PageSkeleton, Panel, ui } from "@/components/ui.js";
import { Delta } from "@/components/app/results-chart.js";
import {
  AnalyticsGate,
  AnalyticsHeader,
  ChangeSub,
  ArticleTitle,
  BarList,
  Note,
  askedScope,
  clock,
  numbers,
  periodText,
  pointsDelta,
  scoped,
  vsText,
} from "@/components/app/analytics-ui.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { getEngagement } from "@/lib/google/ga-analytics.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("analyticsEngagement");

export default async function EngagementPage({ params, searchParams }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-page grid w-full content-start gap-8">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Engagement params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Engagement({ params, searchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const { scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const data = await getEngagement(site, sp?.period, await askedScope(sp));
  const gate = await AnalyticsGate({ site, data, page: "engagement" });
  if (gate) return gate;

  const t = scoped(await getTranslations("Analytics.subpages"), data.scope);
  const te = scoped(await getTranslations("Analytics.subpages.engagement"), data.scope);
  const { num, pct, dec } = await numbers();
  const { period } = data;
  const vs = await vsText(period);
  const when = await periodText(period);
  const points = (n) => t("points", { n });
  const sub = (c, text) => (
    <span className="inline-flex flex-wrap items-center gap-x-1.5">
      {c && !c.flat ? <Delta c={c} /> : null}
      {text ? <span>{text}</span> : null}
    </span>
  );
  const pagesDelta =
    data.pagesPerVisit != null && data.prevPagesPerVisit != null
      ? (() => {
          const d = Math.round((data.pagesPerVisit - data.prevPagesPerVisit) * 10) / 10;
          return d === 0 ? null : { text: dec(Math.abs(d)), good: d > 0, up: d > 0 };
        })()
      : null;

  return (
    <>
      <AnalyticsHeader site={site} data={data} page="engagement" />
      <KpiStrip
        label={te("kpiLabel")}
        items={[
          {
            key: "time",
            label: te("kpi.time"),
            value: clock(data.perUser),
            sub: t("sitePerUser", { time: clock(data.sitePerUser) }),
          },
          {
            key: "done",
            label: te("kpi.done"),
            value: data.done == null ? "—" : pct(data.done),
            sub: (
              <ChangeSub
                c={pointsDelta(data.done, data.prevDone, points)}
                vs={vs}
                fallback={te("kpi.doneSub")}
                noChange={t("noChange")}
              />
            ),
          },
          {
            key: "pages",
            label: te("kpi.pages"),
            value: data.pagesPerVisit == null ? "—" : dec(data.pagesPerVisit),
            sub: sub(pagesDelta, te("kpi.pagesSub")),
          },
          {
            key: "bounce",
            label: te("kpi.bounce"),
            value: data.bounce == null ? "—" : pct(data.bounce),
            sub: sub(pointsDelta(data.bounce, data.prevBounce, points, false), te("kpi.bounceSub")),
          },
        ]}
      />

      <Panel id="done" title={te("done.title")} context={te("done.context")}>
        {data.readToEnd.length ? (
          <BarList
            label={te("done.title")}
            total={1}
            items={data.readToEnd.slice(0, 10).map((a) => ({
              key: a.id,
              label: <ArticleTitle siteId={site.id} article={a} />,
              value: a.done,
              display: pct(a.done),
            }))}
          />
        ) : (
          <p className="text-muted text-sm">{te("done.empty")}</p>
        )}
      </Panel>

      <Panel id="next" title={te("next.title")} context={when}>
        {data.next.length ? (
          <table className={`${ui.table} table-stack`}>
            <thead>
              <tr>
                <th className={ui.th}>{te("next.from")}</th>
                <th className={ui.th}>{te("next.to")}</th>
                <th className={`${ui.th} ${ui.num}`}>{te("next.users")}</th>
              </tr>
            </thead>
            <tbody>
              {data.next.map((r) => (
                <tr key={`${r.from.key}|${r.path}`}>
                  <td className={`${ui.td} max-w-[22rem]`} data-cell="main">
                    <ArticleTitle siteId={site.id} article={r.from} />
                  </td>
                  <td className={`${ui.td} max-w-[22rem]`} data-label={te("next.to")}>
                    {r.to ? (
                      <ArticleTitle siteId={site.id} article={r.to} />
                    ) : (
                      <span className="block truncate">
                        {r.path === "/" ? te("next.home") : r.path}
                      </span>
                    )}
                  </td>
                  <td className={`${ui.td} ${ui.num}`} data-label={te("next.users")}>
                    {num(r.users)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-muted text-sm">{te("next.empty")}</p>
        )}
        <Note>{te("next.note")}</Note>
      </Panel>

      <Panel id="links" title={te("links.title")} context={when}>
        {data.links.length ? (
          <table className={`${ui.table} table-stack`}>
            <thead>
              <tr>
                <th className={ui.th}>{te("links.link")}</th>
                <th className={ui.th}>{te("links.kind")}</th>
                <th className={`${ui.th} ${ui.num}`}>{te("links.clicks")}</th>
              </tr>
            </thead>
            <tbody>
              {data.links.map((l) => (
                <tr key={l.url}>
                  <td className={`${ui.td} max-w-[26rem]`} data-cell="main">
                    <span className="block truncate font-medium">{linkText(l.url)}</span>
                  </td>
                  <td className={ui.td} data-label={te("links.kind")}>
                    {t(`actions.${l.kind}`)}
                  </td>
                  <td className={`${ui.td} ${ui.num}`} data-label={te("links.clicks")}>
                    {num(l.clicks)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-muted text-sm">{te("links.empty")}</p>
        )}
      </Panel>

      <Note>{te("howCounted")}</Note>
    </>
  );
}

/** A clicked link without the scheme ("tel:+48…" stays as it is). */
function linkText(url) {
  return String(url)
    .replace(/^https?:\/\/(www\.)?/, "")
    .replace(/\/$/, "");
}
