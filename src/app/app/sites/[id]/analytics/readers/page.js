// Analityka → Czytelnicy (L.2, D180): readers, new and returning, the
// region most of them come from, devices, cities (known bot and data-centre
// cities left out) and when they read.
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { KpiStrip, PageSkeleton, Panel, ui } from "@/components/ui.js";
import { Delta } from "@/components/app/results-chart.js";
import {
  AnalyticsGate,
  AnalyticsHeader,
  BarList,
  HourGrid,
  Note,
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
import { changePct, getReaders, share } from "@/lib/google/ga-analytics.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("analyticsReaders");

const CITY_ROWS = 8;

export default async function ReadersPage({ params, searchParams }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-page grid w-full content-start gap-8">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Readers params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Readers({ params, searchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const { scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const data = await getReaders(site, sp?.period, await askedScope(sp));
  const gate = await AnalyticsGate({ site, data, page: "readers" });
  if (gate) return gate;

  const tr = scoped(await getTranslations("Analytics.subpages.readers"), data.scope);
  const { num, pct, dec } = await numbers();
  const { period, devices, returning, cities } = data;
  const vs = await vsText(period);
  const when = await periodText(period);
  const c = pctDelta(changePct(data.users, data.prevUsers));
  const byKey = Object.fromEntries(returning.map((r) => [r.key, r]));
  const both = (byKey.new?.users ?? 0) + (byKey.returning?.users ?? 0);
  const ret = byKey.returning;
  const fresh = byKey.new;
  const shownCities = cities.cities.slice(0, CITY_ROWS);
  const others = cities.total - shownCities.reduce((n, x) => n + x.users, 0);
  const deviceUsers = devices.reduce((n, d) => n + d.users, 0);
  const topDevice = deviceUsers ? devices.reduce((a, d) => (d.users > a.users ? d : a)) : null;
  const regionShare = cities.topRegion ? share(cities.topRegion.users, cities.total) : null;

  return (
    <>
      <AnalyticsHeader site={site} data={data} page="readers" />
      <KpiStrip
        label={tr("kpiLabel")}
        items={[
          {
            key: "users",
            label: tr("kpi.users"),
            value: num(data.users),
            sub: (
              <span className="inline-flex flex-wrap items-center gap-x-1.5">
                {c && !c.flat ? <Delta c={c} /> : null}
                <span>{vs ?? when}</span>
              </span>
            ),
          },
          // New vs returning has its own panel below; the KPI says the
          // main device instead of repeating it (F36).
          {
            key: "device",
            label: topDevice
              ? tr("kpi.device", { device: topDevice.key.replace(" ", "") })
              : tr("kpi.deviceNone"),
            value: topDevice ? pct(share(topDevice.users, deviceUsers) ?? 0) : "—",
            sub: topDevice ? tr("kpi.deviceSub", { n: num(topDevice.users) }) : null,
          },
          {
            key: "returning",
            label: tr("kpi.returning"),
            value: pct(share(ret?.users ?? 0, both) ?? 0),
            sub: ret?.users
              ? tr("kpi.returningSub", {
                  n: num(ret.users),
                  visits: dec(ret.third / ret.users),
                })
              : tr("kpi.returningNone"),
          },
          {
            key: "region",
            label: tr("kpi.region"),
            value: regionShare == null ? "—" : pct(regionShare),
            sub: cities.topRegion ? tr("kpi.regionSub", { region: cities.topRegion.region }) : null,
          },
        ]}
      />

      <div className="grid gap-12 lg:grid-cols-2 lg:gap-10">
        <Panel id="devices" title={tr("devices.title")} context={when}>
          {devices.length ? (
            <BarList
              label={tr("devices.title")}
              items={devices.map((d) => ({
                key: d.key,
                label: tr(`devices.${d.key.replace(" ", "")}`),
                note: d.users ? tr("timeNote", { time: clock(d.seconds / d.users) }) : null,
                value: d.users,
                display: num(d.users),
              }))}
            />
          ) : (
            <p className="text-muted text-sm">{tr("empty")}</p>
          )}
        </Panel>
        <Panel id="returning" title={tr("returning.title")} context={when}>
          {returning.length ? (
            <div className="grid gap-3">
              <BarList
                label={tr("returning.title")}
                items={returning.map((r) => ({
                  key: r.key,
                  label: tr(`returning.${r.key}`),
                  value: r.users,
                  display: num(r.users),
                }))}
              />
              {ret?.users && fresh?.users ? (
                <Note>
                  {tr("returning.note", {
                    ret: clock(ret.seconds / ret.users),
                    fresh: clock(fresh.seconds / fresh.users),
                  })}
                </Note>
              ) : null}
            </div>
          ) : (
            <p className="text-muted text-sm">{tr("empty")}</p>
          )}
        </Panel>
      </div>

      <Panel id="cities" title={tr("cities.title")} context={when}>
        {shownCities.length ? (
          <table className={`${ui.table} table-stack stack-grid`}>
            <thead>
              <tr>
                <th className={ui.th}>{tr("cities.city")}</th>
                <th className={`${ui.th} ${ui.num}`}>{tr("cities.users")}</th>
                <th className={ui.th}>{tr("cities.share")}</th>
                <th className={`${ui.th} ${ui.num}`}>{tr("cities.time")}</th>
              </tr>
            </thead>
            <tbody>
              {[
                ...shownCities.map((x) => ({ ...x, key: `${x.city}|${x.region}` })),
                ...(others > 0
                  ? [{ key: "others", city: tr("cities.others"), users: others, seconds: null }]
                  : []),
              ].map((x) => {
                const s = share(x.users, cities.total) ?? 0;
                return (
                  <tr key={x.key}>
                    <td className={`${ui.td} font-medium`} data-cell="main">
                      {x.city}
                      {x.region && x.key !== "others" ? (
                        <span className="text-muted text-small ml-1.5 font-normal">{x.region}</span>
                      ) : null}
                    </td>
                    <td className={`${ui.td} ${ui.num}`} data-label={tr("cities.users")}>
                      {num(x.users)}
                    </td>
                    <td className={`${ui.td} w-[34%]`} data-label={tr("cities.share")}>
                      {/* On the phone just "Udział 51%": the bar needs width (F12). */}
                      <span className="flex items-center gap-2 max-sm:inline">
                        <span className="bg-ground h-2 flex-1 overflow-hidden rounded-full max-sm:hidden">
                          <span
                            className="bg-accent block h-full rounded-full"
                            style={{ width: `${Math.max(2, s * 100)}%` }}
                          />
                        </span>
                        <span className="text-muted max-sm:text-ink w-10 text-right tabular-nums max-sm:w-auto">
                          {pct(s)}
                        </span>
                      </span>
                    </td>
                    <td className={`${ui.td} ${ui.num}`} data-label={tr("cities.time")}>
                      {x.users && x.seconds != null ? clock(x.seconds / x.users) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="text-muted text-sm">{tr("empty")}</p>
        )}
        <Note>{tr("cities.note")}</Note>
      </Panel>

      <Panel id="hours" title={tr("hours.title")} context={tr("hours.context")}>
        {data.hours.flat().some(Boolean) ? (
          <HourGrid grid={data.hours} />
        ) : (
          <p className="text-muted text-sm">{tr("empty")}</p>
        )}
      </Panel>
    </>
  );
}
