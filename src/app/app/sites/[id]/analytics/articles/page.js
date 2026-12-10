// Analityka → Artykuły (L.2): every published article with its GA4 and
// Search Console numbers, search, filters, sorting by column (state in the
// URL), CSV, and topic groups (keyword clusters of the calendar topics).
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ArrowDown, ArrowUp, Download } from "lucide-react";
import { Dash, KpiStrip, PageSkeleton, Panel, ui } from "@/components/ui.js";
import { Delta } from "@/components/app/results-chart.js";
import {
  AnalyticsGate,
  AnalyticsHeader,
  ArticleTitle,
  ChangeCell,
  Note,
  Position,
  analyticsHref,
  clock,
  numbers,
  pctDelta,
  periodText,
} from "@/components/app/analytics-ui.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { getArticles } from "@/lib/google/ga-analytics.js";
import { filterArticles, sortArticles, SORTS } from "@/lib/google/ga-articles.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("analyticsArticles");

export default async function AnalyticsArticlesPage({ params, searchParams }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-page grid w-full content-start gap-8">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Articles params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

const COLUMNS = [
  { key: "published", sort: "published" },
  { key: "views", sort: "views", num: true },
  { key: "change", sort: "change", num: true, prev: true },
  { key: "users", sort: "users", num: true },
  { key: "time", sort: "time", num: true },
  { key: "done", sort: "done", num: true },
  { key: "search", sort: "search", num: true },
  { key: "position", sort: "position", num: true, gsc: true },
  { key: "conversions", sort: "conversions", num: true },
];

async function Articles({ params, searchParams }) {
  const { id } = await params;
  const sp = (await searchParams) ?? {};
  const { scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const data = await getArticles(site, sp.period);
  const gate = await AnalyticsGate({ site, data, page: "articles" });
  if (gate) return gate;

  const ta = await getTranslations("Analytics.subpages.articles");
  const { num, pct, pos, date } = await numbers();
  const { period, kpis } = data;
  const when = await periodText(period);
  const q = typeof sp.q === "string" ? sp.q.slice(0, 100) : "";
  const group = typeof sp.group === "string" ? sp.group : "";
  const only = sp.only === "losing" || sp.only === "conversions" ? sp.only : "";
  const sort = SORTS.includes(sp.sort) ? sp.sort : "views";
  const dir = sp.dir === "asc" ? "asc" : "desc";
  const rows = sortArticles(filterArticles(data.rows, { q, group, only }), sort, dir);
  const base = analyticsHref(site.id, "/articles");
  const state = {
    ...(period.key !== "28" ? { period: period.key } : {}),
    ...(q ? { q } : {}),
    ...(group ? { group } : {}),
    ...(only ? { only } : {}),
    ...(sort !== "views" ? { sort } : {}),
    ...(dir !== "desc" ? { dir } : {}),
  };
  const href = (change) => {
    const s = new URLSearchParams(
      Object.entries({ ...state, ...change }).filter(([, v]) => v != null && v !== ""),
    ).toString();
    return s ? `${base}?${s}` : base;
  };
  const keep = Object.fromEntries(Object.entries(state).filter(([k]) => k !== "period"));
  const cols = COLUMNS.filter((c) => (!c.prev || period.prev) && (!c.gsc || data.gsc));
  const groups = data.groups.filter((g) => g.id);

  return (
    <>
      <AnalyticsHeader
        site={site}
        data={data}
        page="articles"
        keep={keep}
        actions={
          <a
            href={`${base}/export${period.key !== "28" ? `?period=${period.key}` : ""}`}
            className={ui.secondary}
            download
          >
            <Download size={16} strokeWidth={2} aria-hidden="true" />
            {ta("csv")}
          </a>
        }
      />
      <KpiStrip
        label={ta("kpiLabel")}
        items={[
          {
            key: "published",
            label: ta("kpi.published"),
            value: num(kpis.published),
            sub: ta("kpi.recent", { count: kpis.recent, n: num(kpis.recent) }),
          },
          {
            key: "read",
            label: ta("kpi.read"),
            value: ta("kpi.readValue", { read: num(kpis.read), all: num(kpis.published) }),
            sub: when,
          },
          ...(kpis.firstPage != null
            ? [
                {
                  key: "firstPage",
                  label: ta("kpi.firstPage"),
                  value: num(kpis.firstPage),
                  sub: ta("kpi.firstPageSub"),
                },
              ]
            : []),
          {
            key: "conversions",
            label: ta("kpi.conversions"),
            value: num(kpis.withConversions),
            sub: ta("kpi.conversionsSub", { count: kpis.conversions, n: num(kpis.conversions) }),
          },
        ]}
      />

      <Panel id="all" title={ta("all.title")} context={ta("all.context", { period: when })}>
        <form method="get" action={base} className="flex flex-wrap items-end gap-2">
          {period.key !== "28" ? <input type="hidden" name="period" value={period.key} /> : null}
          {sort !== "views" ? <input type="hidden" name="sort" value={sort} /> : null}
          {dir !== "desc" ? <input type="hidden" name="dir" value={dir} /> : null}
          <label className="grid min-w-[14rem] flex-1 gap-1">
            <span className={ui.label}>{ta("filters.search")}</span>
            <input type="search" name="q" defaultValue={q} className={ui.input} />
          </label>
          {groups.length ? (
            <label className="grid gap-1">
              <span className={ui.label}>{ta("filters.group")}</span>
              <select name="group" defaultValue={group} className={ui.select}>
                <option value="">{ta("filters.allGroups")}</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="grid gap-1">
            <span className={ui.label}>{ta("filters.show")}</span>
            <select name="only" defaultValue={only} className={ui.select}>
              <option value="">{ta("filters.everything")}</option>
              {period.prev ? <option value="losing">{ta("filters.losing")}</option> : null}
              <option value="conversions">{ta("filters.conversions")}</option>
            </select>
          </label>
          <button type="submit" className={ui.secondary}>
            {ta("filters.apply")}
          </button>
          {q || group || only ? (
            <Link href={href({ q: null, group: null, only: null })} className={ui.ghost}>
              {ta("filters.clear")}
            </Link>
          ) : null}
        </form>

        {rows.length ? (
          <div className="overflow-x-auto">
            <table className={`${ui.table} table-stack min-w-[58rem]`}>
              <thead>
                <tr>
                  <th className={ui.th}>{ta("col.article")}</th>
                  {cols.map((c) => {
                    const on = sort === c.sort;
                    const next = on && dir === "desc" ? "asc" : "desc";
                    const Icon = dir === "asc" ? ArrowUp : ArrowDown;
                    return (
                      <th
                        key={c.key}
                        className={`${ui.th} ${c.num ? ui.num : ""}`}
                        aria-sort={on ? (dir === "asc" ? "ascending" : "descending") : undefined}
                      >
                        <Link
                          href={href({
                            sort: c.sort === "views" ? null : c.sort,
                            dir: next === "desc" ? null : next,
                          })}
                          className="hover:text-ink inline-flex items-center gap-1"
                        >
                          {ta(`col.${c.key}`)}
                          {on ? <Icon size={12} strokeWidth={2.4} aria-hidden="true" /> : null}
                        </Link>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id}>
                    <td className={`${ui.td} max-w-[22rem]`} data-cell="main">
                      <ArticleTitle siteId={site.id} article={a} sub={a.groupName} />
                    </td>
                    {cols.map((c) => (
                      <td
                        key={c.key}
                        className={`${ui.td} ${c.num ? ui.num : ""} ${c.key === "views" ? "font-medium" : ""}`}
                        data-label={ta(`col.${c.key}`)}
                      >
                        {c.key === "published" ? (
                          <span className="text-muted whitespace-nowrap">
                            {a.publishAt ? date(a.publishAt) : "—"}
                          </span>
                        ) : c.key === "views" ? (
                          num(a.views)
                        ) : c.key === "change" ? (
                          <ChangeCell row={a} />
                        ) : c.key === "users" ? (
                          num(a.users)
                        ) : c.key === "time" ? (
                          a.users ? (
                            clock(a.perUser)
                          ) : (
                            <Dash />
                          )
                        ) : c.key === "done" ? (
                          a.done == null ? (
                            <Dash />
                          ) : (
                            pct(a.done)
                          )
                        ) : c.key === "search" ? (
                          a.searchShare == null ? (
                            <Dash />
                          ) : (
                            pct(a.searchShare)
                          )
                        ) : c.key === "position" ? (
                          <Position now={a.position} before={a.prevPosition} pos={pos} />
                        ) : a.conversions ? (
                          num(a.conversions)
                        ) : (
                          <span className="text-muted">0</span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-muted text-sm">{ta("all.none")}</p>
        )}
      </Panel>

      {groups.length ? (
        <Panel id="groups" title={ta("groups.title")} context={ta("groups.context")}>
          <div className="overflow-x-auto">
            <table className={`${ui.table} table-stack min-w-[40rem]`}>
              <thead>
                <tr>
                  <th className={ui.th}>{ta("groups.group")}</th>
                  <th className={`${ui.th} ${ui.num}`}>{ta("groups.count")}</th>
                  <th className={ui.th}>{ta("groups.views")}</th>
                  {period.prev ? (
                    <th className={`${ui.th} ${ui.num}`}>{ta("groups.change")}</th>
                  ) : null}
                  <th className={`${ui.th} ${ui.num}`}>{ta("groups.time")}</th>
                  <th className={`${ui.th} ${ui.num}`}>{ta("groups.conversions")}</th>
                </tr>
              </thead>
              <tbody>
                {data.groups.map((g) => {
                  const max = Math.max(1, ...data.groups.map((x) => x.views));
                  const c = pctDelta(g.change);
                  return (
                    <tr key={g.id ?? "none"}>
                      <td className={`${ui.td} font-medium`} data-cell="main">
                        {g.id ? (
                          <Link
                            href={href({ group: g.id })}
                            className="hover:text-accent-hover underline-offset-4 hover:underline"
                          >
                            {g.name}
                          </Link>
                        ) : (
                          <span className="text-muted font-normal">{ta("groups.none")}</span>
                        )}
                      </td>
                      <td className={`${ui.td} ${ui.num}`} data-label={ta("groups.count")}>
                        {num(g.count)}
                      </td>
                      <td className={`${ui.td} w-[30%]`} data-label={ta("groups.views")}>
                        <span className="flex items-center gap-2">
                          <span className="bg-ground h-2 flex-1 overflow-hidden rounded-full">
                            <span
                              className="bg-accent block h-full rounded-full"
                              style={{
                                width: `${Math.max(g.views ? 2 : 0, (g.views / max) * 100)}%`,
                              }}
                            />
                          </span>
                          <span className="w-14 text-right tabular-nums">{num(g.views)}</span>
                        </span>
                      </td>
                      {period.prev ? (
                        <td className={`${ui.td} ${ui.num}`} data-label={ta("groups.change")}>
                          {c && !c.flat ? <Delta c={c} /> : <Dash />}
                        </td>
                      ) : null}
                      <td className={`${ui.td} ${ui.num}`} data-label={ta("groups.time")}>
                        {g.users ? clock(g.perUser) : <Dash />}
                      </td>
                      <td className={`${ui.td} ${ui.num}`} data-label={ta("groups.conversions")}>
                        {g.conversions ? num(g.conversions) : <span className="text-muted">0</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      ) : null}

      <Note>
        {ta("howCounted")}
        {data.gsc ? ` ${ta("howCountedGsc")}` : null}
      </Note>
    </>
  );
}
