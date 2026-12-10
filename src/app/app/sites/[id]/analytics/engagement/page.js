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

  const nextGroups = [];
  for (const r of data.next) {
    let g = nextGroups.find((x) => x.from.key === r.from.key);
    if (!g) nextGroups.push((g = { from: r.from, rows: [] }));
    g.rows.push(r);
  }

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
        {/* One block per start page with where people went (S14), not the
            start page repeated on every row. */}
        {nextGroups.length ? (
          <div className="grid">
            <div className="border-line-strong text-muted text-small grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_4rem] gap-4 border-b pb-2 font-medium max-md:hidden">
              <span>{te("next.from")}</span>
              <span>{te("next.to")}</span>
              <span className="text-right">{te("next.users")}</span>
            </div>
            {nextGroups.map((g) => (
              <div
                key={g.from.key}
                className="border-line grid gap-x-4 gap-y-2 border-b py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_4rem]"
              >
                <div className="min-w-0 text-sm">
                  <ArticleTitle siteId={site.id} article={g.from} />
                </div>
                <ul className="grid gap-2 text-sm max-md:pl-4 md:col-span-2">
                  {g.rows.map((r) => (
                    <li
                      key={r.path}
                      className="grid grid-cols-[minmax(0,1fr)_4rem] items-baseline gap-4"
                    >
                      <span className="min-w-0">
                        {r.to ? (
                          <ArticleTitle siteId={site.id} article={r.to} />
                        ) : (
                          <span className="block truncate">
                            {r.path === "/" ? te("next.home") : r.path}
                          </span>
                        )}
                      </span>
                      <span className="text-right tabular-nums">
                        <span className="sr-only">{te("next.users")}: </span>
                        {num(r.users)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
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
              {groupLinks(data.links).map((l) => (
                <tr key={l.key}>
                  <td className={`${ui.td} max-w-[26rem]`} data-cell="main">
                    <span className="grid gap-0.5">
                      <span
                        className="block truncate font-medium"
                        title={l.count > 1 ? undefined : l.url}
                      >
                        {l.count > 1 ? l.host : linkText(l.url)}
                      </span>
                      {l.count > 1 ? (
                        <span className="text-muted text-small">
                          {te("links.group", { count: l.count })}
                        </span>
                      ) : null}
                    </span>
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
/**
 * Links of one kind to one host as one row ("elvanto.eu · 4 linki"), so
 * form addresses with long IDs don't fill the list (F13). By clicks.
 */
function groupLinks(links) {
  const groups = new Map();
  for (const l of links) {
    let host = null;
    try {
      const u = new URL(l.url);
      if (u.protocol === "http:" || u.protocol === "https:")
        host = u.hostname.replace(/^www\./, "");
    } catch {
      host = null;
    }
    const key = host ? `${l.kind}|${host}` : `${l.kind}|${l.url}`;
    const g = groups.get(key) ?? { key, kind: l.kind, host, url: l.url, clicks: 0, count: 0 };
    g.clicks += l.clicks;
    g.count += 1;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.clicks - a.clicks);
}

function linkText(url) {
  return String(url)
    .replace(/^https?:\/\/(www\.)?/, "")
    .replace(/\/$/, "");
}
