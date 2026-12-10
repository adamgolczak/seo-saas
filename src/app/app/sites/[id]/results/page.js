// Wyniki (D165, D168, D169): where the site stands in Google.
// - Search Console connected (17b): direction A "Wykres": four tiles for
//   the last week, one weekly chart with the start marked, phrases / pages
//   / our articles of the last 28 days, phrases close to the first page,
//   and the change since the start.
// - Not connected: a strong "Połącz z Google" panel (more and fresher
//   data, D169), then the DataForSEO snapshots (start and monthly) and the
//   phrases the site already shows for. No customer work needed.
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Check } from "lucide-react";
import {
  Dash,
  EmptyState,
  KpiStrip,
  Notice,
  PageHeader,
  PageSkeleton,
  Panel,
  Pill,
  StatusDot,
  TabNav,
  TextLink,
  ui,
} from "@/components/ui.js";
import { LiveRefresh } from "@/components/app/live-refresh.js";
import { Delta, ResultsChart } from "@/components/app/results-chart.js";
import { ConnectGoogleLink } from "@/components/app/google-connect.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite, siteHost } from "@/lib/sites.js";
import { getResults, startText, vsStart } from "@/lib/ranks/results.js";
import { googleResults } from "@/lib/google/results.js";
import { googleConfigured } from "@/lib/google/client.js";
import { addDays } from "@/lib/google/weeks.js";
import { siteDomain } from "@/lib/ranks/tracking.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("results");

const TABS = ["queries", "pages", "ours"];
const ROWS = 20;

export default async function ResultsPage({ params, searchParams }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-page grid w-full content-start gap-8">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Results params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Results({ params, searchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const { scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const g = await googleResults(site);
  if (g.connected) return <GscResults site={site} g={g} sp={sp} />;
  return <SnapshotResults site={site} conn={g.conn} />;
}

// ---------------------------------------------------------------------------
// With Search Console

const utc = (ymd) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

function rangeText(format, from, to) {
  const a = utc(from);
  const b = utc(to);
  const opts = { timeZone: "UTC" };
  const same = a.getUTCMonth() === b.getUTCMonth();
  return `${format.dateTime(a, same ? { ...opts, day: "numeric" } : { ...opts, day: "numeric", month: "long" })} – ${format.dateTime(b, { ...opts, day: "numeric", month: "long" })}`;
}

/** Position change (lower is better), said in words by <Delta> (F46). */
function positionDelta(now, prev) {
  if (now == null || prev == null) return null;
  const d = now - prev;
  if (Math.abs(d) < 0.05) return { flat: true };
  return { places: Math.round(Math.abs(d) * 10) / 10, good: d < 0, up: d < 0 };
}

function countDelta(now, prev, format) {
  if (now == null || prev == null) return null;
  const d = now - prev;
  if (d === 0) return { flat: true };
  return { text: format.number(Math.abs(d), { useGrouping: "always" }), good: d > 0, up: d > 0 };
}

function percentDelta(now, before, format) {
  if (now == null || before == null) return null;
  if (!before) return countDelta(now, before, format);
  const d = (now - before) / before;
  if (Math.abs(d) < 0.005) return { flat: true };
  return {
    text: format.number(Math.abs(d), { style: "percent", maximumFractionDigits: 0 }),
    good: d > 0,
    up: d > 0,
  };
}

function pathOf(url) {
  try {
    const u = new URL(url);
    return decodeURI(u.pathname) || "/";
  } catch {
    return url;
  }
}

async function GscResults({ site, g, sp }) {
  const t = await getTranslations("Results");
  const tg = await getTranslations("Results.gsc");
  const format = await getFormatter();
  const num = (v) => (v == null ? "—" : format.number(v, { useGrouping: "always" }));
  const pos = (v) =>
    v == null ? "—" : format.number(v, { maximumFractionDigits: 1, minimumFractionDigits: 1 });
  const day = (d) =>
    format.dateTime(new Date(d), { day: "numeric", month: "long", year: "numeric" });
  const startShort = g.start
    ? format.dateTime(new Date(g.start), { day: "numeric", month: "long" })
    : null;

  const header = (
    <PageHeader
      title={t("title")}
      eyebrow={siteHost(site.url) || site.name}
      sub={g.start ? tg("leadSince", { date: day(g.start) }) : tg("lead")}
      actions={
        <span className="text-muted text-small inline-flex items-center gap-2">
          <StatusDot status="ok" />
          {tg("connected")}
        </span>
      }
    />
  );

  if (g.collecting) {
    const syncing = !g.conn.syncedAt;
    return (
      <>
        <LiveRefresh active={syncing} />
        {header}
        <EmptyState title={syncing ? tg("syncingTitle") : tg("collectingTitle")}>
          {syncing ? tg("syncing") : tg("collecting")}
        </EmptyState>
      </>
    );
  }

  const last = g.weeks.at(-1);
  const lastEnd = addDays(last.weekStart, 6);
  const tab = TABS.includes(sp?.tab) ? sp.tab : "queries";
  const all = sp?.all === "1";
  const base = `/app/sites/${site.id}/results`;
  const lists = { queries: g.queries, pages: g.pages, ours: g.ourPages };
  const counts = {
    queries: g.list?.queryCount ?? g.queries.length,
    pages: g.list?.pageCount ?? g.pages.length,
    ours: g.ourPages.length,
  };
  const rows = lists[tab].slice(0, all ? undefined : ROWS);
  const period = g.list ? rangeText(format, g.list.periodStart, g.list.periodEnd) : "";
  const k = Object.fromEntries(g.kpis.map((x) => [x.metric, x]));

  return (
    <>
      {header}
      <ResultsChart
        weeks={g.weeks}
        kpis={g.kpis}
        startDate={g.startDate}
        startLabel={startShort}
        periodRange={period}
      />

      <section id="szczegoly" className="grid scroll-mt-6 gap-3.5">
        <TabNav
          label={tg("tabs.label")}
          current={tab}
          items={TABS.map((key) => ({
            key,
            label: tg(`tabs.${key}`),
            count: counts[key],
            href: `${base}?tab=${key}#szczegoly`,
          }))}
        />
        <p className="text-muted text-small">
          {tab === "queries"
            ? tg("period", { range: period })
            : tg("periodPages", { range: period })}
        </p>
        {rows.length === 0 ? (
          <p className="text-muted text-sm">
            {tg(tab === "queries" ? "emptyQueries" : tab === "pages" ? "emptyPages" : "emptyOurs")}
          </p>
        ) : tab === "queries" ? (
          <div className="relative overflow-x-auto">
            <table className={`${ui.table} table-stack stack-grid min-w-[52rem]`}>
              <thead>
                <tr>
                  <th className={ui.th}>{tg("col.query")}</th>
                  <th className={`${ui.th} ${ui.num}`}>{tg("col.clicks")}</th>
                  <th className={`${ui.th} ${ui.num}`}>{tg("col.impressions")}</th>
                  <th className={`${ui.th} ${ui.num}`}>{tg("col.position")}</th>
                  <th className={`${ui.th} ${ui.num}`}>{tg("col.positionChange")}</th>
                  <th className={ui.th}>{tg("col.page")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const c = positionDelta(r.position, r.prevPosition);
                  return (
                    <tr key={r.query}>
                      <td className={`${ui.td} min-w-56 font-medium`} data-cell="main">
                        {r.query}
                      </td>
                      <td className={`${ui.td} ${ui.num}`} data-label={tg("col.clicks")}>
                        {num(r.clicks)}
                      </td>
                      <td className={`${ui.td} ${ui.num}`} data-label={tg("col.impressions")}>
                        {num(r.impressions)}
                      </td>
                      <td className={`${ui.td} ${ui.num}`} data-label={tg("col.position")}>
                        {pos(r.position)}
                      </td>
                      <td className={`${ui.td} ${ui.num}`} data-label={tg("col.positionChange")}>
                        {r.prevPosition == null ? (
                          <Pill tone="info">{tg("new")}</Pill>
                        ) : c?.flat ? (
                          <Dash />
                        ) : (
                          <Delta c={c} />
                        )}
                      </td>
                      <td className={`${ui.td} max-w-72`} data-label={tg("col.page")}>
                        <PageCell url={r.page} ours={r.ours} label={tg("ours")} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="relative overflow-x-auto">
            <table className={`${ui.table} table-stack stack-grid min-w-[44rem]`}>
              <thead>
                <tr>
                  <th className={ui.th}>{tg("col.page")}</th>
                  <th className={`${ui.th} ${ui.num}`}>{tg("col.clicks")}</th>
                  <th className={`${ui.th} ${ui.num}`}>{tg("col.impressions")}</th>
                  <th className={`${ui.th} ${ui.num}`}>{tg("col.position")}</th>
                  <th className={`${ui.th} ${ui.num}`}>{tg("col.clicksChange")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const c = countDelta(r.clicks, r.prevClicks, format);
                  return (
                    <tr key={r.page}>
                      <td className={`${ui.td} max-w-96`} data-cell="main">
                        <PageCell
                          url={r.page}
                          ours={tab === "pages" && r.ours}
                          label={tg("ours")}
                          strong
                        />
                      </td>
                      <td className={`${ui.td} ${ui.num}`} data-label={tg("col.clicks")}>
                        {num(r.clicks)}
                      </td>
                      <td className={`${ui.td} ${ui.num}`} data-label={tg("col.impressions")}>
                        {num(r.impressions)}
                      </td>
                      <td className={`${ui.td} ${ui.num}`} data-label={tg("col.position")}>
                        {pos(r.position)}
                      </td>
                      <td className={`${ui.td} ${ui.num}`} data-label={tg("col.clicksChange")}>
                        {r.prevClicks == null && r.prevImpressions == null ? (
                          <Pill tone="info">{tg("new")}</Pill>
                        ) : c?.flat ? (
                          <Dash />
                        ) : (
                          <Delta c={c} />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {lists[tab].length > ROWS ? (
          <TextLink
            href={all ? `${base}?tab=${tab}#szczegoly` : `${base}?tab=${tab}&all=1#szczegoly`}
          >
            {all ? tg("fewer") : tg("all", { count: num(counts[tab]) })}
          </TextLink>
        ) : null}
      </section>

      <div className="grid gap-12 lg:grid-cols-2 lg:gap-10">
        <section className="grid min-w-0 content-start gap-3">
          <h2 className="panel-title">{tg("near.title")}</h2>
          <p className="text-muted text-sm leading-normal">{tg("near.lead")}</p>
          {g.near.length ? (
            <table className={ui.table}>
              <thead>
                <tr>
                  <th className={ui.th}>{tg("col.query")}</th>
                  <th className={`${ui.th} ${ui.num}`}>{tg("col.position")}</th>
                  <th className={`${ui.th} ${ui.num}`}>{tg("col.impressions")}</th>
                </tr>
              </thead>
              <tbody>
                {g.near.map((r) => (
                  <tr key={r.query}>
                    <td className={`${ui.td} font-medium`}>{r.query}</td>
                    <td className={`${ui.td} ${ui.num}`}>{pos(r.position)}</td>
                    <td className={`${ui.td} ${ui.num}`}>{num(r.impressions)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-muted text-sm">{tg("near.empty")}</p>
          )}
        </section>

        {g.hasBefore && g.start ? (
          <section className="grid min-w-0 content-start gap-3">
            <h2 className="panel-title">{tg("sinceStart.title")}</h2>
            <p className="text-muted text-sm leading-normal">
              {tg("sinceStart.lead", { date: startShort })}
            </p>
            <div className="relative overflow-x-auto">
              <table className={ui.table}>
                <thead>
                  <tr>
                    <th className={ui.th}>
                      <span className="sr-only">{tg("colValue")}</span>
                    </th>
                    <th className={`${ui.th} ${ui.num}`}>{tg("sinceStart.colBefore")}</th>
                    <th className={`${ui.th} ${ui.num}`}>{tg("sinceStart.colNow")}</th>
                    <th className={`${ui.th} ${ui.num}`}>{tg("sinceStart.colChange")}</th>
                  </tr>
                </thead>
                <tbody>
                  {["impressions", "clicks", "queries", "position"].map((m) => {
                    const x = k[m];
                    const c =
                      m === "position"
                        ? positionDelta(x.now, x.before)
                        : m === "queries"
                          ? countDelta(x.now, x.before, format)
                          : percentDelta(x.now, x.before, format);
                    const f = m === "position" ? pos : num;
                    return (
                      <tr key={m}>
                        <td className={ui.td}>{tg(`sinceStart.${m}`)}</td>
                        <td className={`${ui.td} ${ui.num}`}>{f(x.before)}</td>
                        <td className={`${ui.td} ${ui.num}`}>{f(x.now)}</td>
                        <td className={`${ui.td} ${ui.num}`}>
                          {c && !c.flat ? <Delta c={c} /> : <Dash />}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}
      </div>

      <p className="text-muted text-small max-w-[46rem] leading-relaxed">
        {tg("howCounted", {
          day: g.list
            ? format.dateTime(utc(g.list.periodEnd), {
                day: "numeric",
                month: "long",
                timeZone: "UTC",
              })
            : "—",
          date: format.dateTime(utc(lastEnd), { day: "numeric", month: "long", timeZone: "UTC" }),
        })}
      </p>
    </>
  );
}

function PageCell({ url, ours, label, strong = false }) {
  if (!url) return <Dash />;
  return (
    <span className="flex min-w-0 items-center gap-2">
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className={`${strong ? "text-ink font-medium" : "text-muted"} hover:text-ink truncate underline-offset-4 hover:underline`}
      >
        {pathOf(url)}
      </a>
      {ours ? <Pill tone="info">{label}</Pill> : null}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Without Search Console: "Połącz z Google", then the DataForSEO snapshots.

async function ConnectPanel({ site, conn }) {
  const t = await getTranslations("Results");
  const tg = await getTranslations("Google");
  const status = conn?.status ?? "none";
  const back = `/app/sites/${site.id}/results`;
  if (["locating", "verifying", "failed", "reconnect"].includes(status)) {
    const working = status === "locating" || status === "verifying";
    return (
      <>
        <LiveRefresh active={working} />
        <Notice
          tone={working ? "info" : "warn"}
          action={
            <TextLink href={`/app/sites/${site.id}/connections/search-console`}>
              {t("gsc.openConnection")}
            </TextLink>
          }
        >
          {working ? t("gsc.working") : t("gsc.problem")}
        </Notice>
      </>
    );
  }
  const configured = googleConfigured();
  return (
    <section className="border-line grid overflow-hidden rounded-xl border lg:grid-cols-[1.1fr_1fr]">
      <div className="grid content-start gap-4 p-6 sm:p-7">
        <h2 className="text-[1.25rem] leading-snug font-semibold tracking-[-0.01em]">
          {t("connect.title")}
        </h2>
        <p className="text-muted text-sm leading-normal">{t("connect.lead")}</p>
        <ul className="grid gap-2.5">
          {["weekly", "all", "articles", "history"].map((k) => (
            <li key={k} className="flex gap-2.5 text-sm leading-snug">
              <Check
                size={16}
                strokeWidth={2.4}
                aria-hidden="true"
                className="text-accent mt-0.5 flex-none"
              />
              {tg(`benefits.${k}`)}
            </li>
          ))}
        </ul>
        {configured ? (
          <div className="grid justify-items-start gap-2">
            <ConnectGoogleLink siteId={site.id} back={back} />
            <p className="text-muted text-small max-w-[34rem] leading-normal">
              {tg("connectNote")}
            </p>
          </div>
        ) : (
          <p className="text-muted text-small">{tg("unavailable")}</p>
        )}
      </div>
      <div className="bg-ground grid content-center gap-3 p-6 sm:p-7">
        <span className="border-line-strong bg-surface text-muted justify-self-start rounded-full border px-2 py-0.5 text-xs font-medium">
          {t("connect.sample")}
        </span>
        <div className="bg-surface grid gap-2.5 rounded-lg p-4">
          <span className="text-muted text-small">{t("connect.sampleTitle")}</span>
          <SampleChart label={t("connect.sampleChart")} />
        </div>
        <p className="text-muted text-small">{t("connect.sampleNote")}</p>
      </div>
    </section>
  );
}

/** Illustration only: a flat line, then growth after the start. */
function SampleChart({ label }) {
  const before = [104, 102, 106, 100, 104, 107, 105, 101, 103, 104, 99, 103, 102, 102];
  const after = [102, 100, 97, 95, 88, 84, 81, 73, 69, 63, 60, 53, 44];
  const xs = (i) => 4 + i * 16.3;
  const pts = (arr, off) => arr.map((v, i) => `${xs(i + off).toFixed(1)},${v}`).join(" ");
  const off = before.length - 1;
  return (
    <svg viewBox="0 0 420 140" className="block h-auto w-full" role="img" aria-label={label}>
      {[128, 76, 24].map((y) => (
        <line key={y} x1="4" x2="416" y1={y} y2={y} className="stroke-line" strokeWidth="1" />
      ))}
      <polygon
        points={`${xs(off)},128 ${pts(after, off)} ${xs(off + after.length - 1)},128`}
        className="fill-accent-soft"
      />
      <line
        x1={xs(off)}
        x2={xs(off)}
        y1="10"
        y2="128"
        className="stroke-muted"
        strokeDasharray="3 3"
      />
      <polyline
        points={pts(before, 0)}
        fill="none"
        className="stroke-chart-muted"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <polyline
        points={pts(after, off)}
        fill="none"
        className="stroke-accent"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

async function SnapshotResults({ site, conn }) {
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
  const panel = <ConnectPanel site={site} conn={conn} />;

  if (data.empty) {
    return (
      <>
        <LiveRefresh active={data.running} />
        {header}
        {panel}
        {/* When, not "wkrótce" (F19); an address Google can't rank says so. */}
        <EmptyState
          title={
            data.running
              ? t("empty.runningTitle")
              : siteDomain(site.url)
                ? t("empty.waitingTitle")
                : t("empty.privateTitle")
          }
        >
          {data.running
            ? t("empty.running")
            : siteDomain(site.url)
              ? t("empty.waiting")
              : t("empty.private")}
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
      {panel}
      <section className="grid gap-2">
        <h2 className="panel-title">{t("monthly.title")}</h2>
        <KpiStrip items={kpis} label={t("kpi.label")} />
        <p className="text-muted text-small">
          {baseline.id === latest.id
            ? t("kpi.onlyStart", { date: measured(latest) })
            : t("kpi.dates", { start: measured(baseline), date: measured(latest) })}
        </p>
      </section>

      <Panel title={t("shows.title")} context={t("shows.context", { date: measured(latest) })}>
        {data.shows.length ? (
          <div className="relative overflow-x-auto">
            <table className={`${ui.table} table-stack stack-grid min-w-[36rem]`}>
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
