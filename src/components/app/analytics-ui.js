// Analityka (L.2): pieces every subpage shares. Server components: the
// header with the period switch, what shows instead of numbers (no GA4,
// connecting, first sync, no article yet), bar lists, sparklines, the
// channel chart and the reading-hours grid. Text comes from
// Analytics.subpages.
import Link from "next/link";
import { cookies } from "next/headers";
import { getFormatter, getTranslations } from "next-intl/server";
import { BarChart3, Compass, MousePointerClick, RefreshCw } from "lucide-react";
import { Dash, EmptyState, Notice, PageHeader, Pill, TextLink, ui } from "@/components/ui.js";
import { LiveRefresh } from "@/components/app/live-refresh.js";
import { ScopeSwitch } from "@/components/app/analytics-scope.js";
import { SCOPE_COOKIE } from "@/lib/google/ga-scope.js";
import { Delta } from "@/components/app/results-chart.js";
import { ConnectGaLink, GA_SETUP_HELP } from "@/components/app/ga-section.js";
import { googleConfigured } from "@/lib/google/client.js";
import { siteHost } from "@/lib/sites.js";

const cx = (...c) => c.filter(Boolean).join(" ");

export const analyticsHref = (siteId, page = "") => `/app/sites/${siteId}/analytics${page}`;

/** The scope asked for (D181): `?scope=` first, then the remembered one. */
export async function askedScope(sp) {
  if (sp?.scope) return String(sp.scope);
  return (await cookies()).get(SCOPE_COOKIE)?.value ?? null;
}

/**
 * A translator that prefers the `site.<key>` text on the whole-site scope
 * (copy that names articles has a whole-site version there), else `<key>`.
 */
export function scoped(t, scope) {
  return (key, values) =>
    scope === "site" && t.has(`site.${key}`) ? t(`site.${key}`, values) : t(key, values);
}

/** Seconds → "2:05" (reading time in tables and tiles). */
export function clock(seconds) {
  const s = Math.max(0, Math.round(seconds ?? 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** A change in percent for <Delta>: null when there is none to show. */
export function pctDelta(pct) {
  if (pct == null) return null;
  if (pct === 0) return { flat: true };
  return { text: `${Math.abs(pct)}%`, good: pct > 0, up: pct > 0 };
}

/** A change of a share in percentage points for <Delta> (`goodUp`: higher is better). */
export function pointsDelta(now, before, label, goodUp = true) {
  if (now == null || before == null) return null;
  const d = Math.round((now - before) * 100);
  if (d === 0) return { flat: true };
  return { text: label(Math.abs(d)), good: goodUp ? d > 0 : d < 0, up: d > 0 };
}

/**
 * A KPI's line under the number (S3): an arrow and "vs poprzednie 28 dni"
 * when there is a change, "bez zmian" alone when there is none, else
 * `fallback` (no earlier period to compare with). `c` from pctDelta or
 * pointsDelta; `lead` replaces the delta (e.g. "nowe źródło").
 */
export function ChangeSub({ c, vs, fallback, noChange, lead }) {
  if (lead) return lead;
  if (c?.flat) return <span>{noChange}</span>;
  if (c)
    return (
      <span className="inline-flex flex-wrap items-center gap-x-1.5">
        <Delta c={c} />
        {vs || fallback ? <span>{vs ?? fallback}</span> : null}
      </span>
    );
  return fallback ? <span>{fallback}</span> : null;
}

/** Number formatters of one request. */
export async function numbers() {
  const format = await getFormatter();
  const utc = (ymd) => {
    const [y, m, d] = String(ymd).split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d));
  };
  return {
    format,
    num: (v) => (v == null ? "—" : format.number(v, { useGrouping: "always" })),
    pct: (v) =>
      v == null ? "—" : format.number(v, { style: "percent", maximumFractionDigits: 0 }),
    pos: (v) =>
      v == null ? "—" : format.number(v, { maximumFractionDigits: 1, minimumFractionDigits: 1 }),
    dec: (v) =>
      v == null ? "—" : format.number(v, { maximumFractionDigits: 1, minimumFractionDigits: 1 }),
    day: (ymd) => format.dateTime(utc(ymd), { day: "numeric", month: "short", timeZone: "UTC" }),
    longDay: (ymd) => format.dateTime(utc(ymd), { day: "numeric", month: "long", timeZone: "UTC" }),
    date: (d) => format.dateTime(new Date(d), { day: "numeric", month: "short" }),
  };
}

/** The period switch: links, so the period stays in the URL. */
export async function PeriodSwitch({ href, period, keep = {} }) {
  const t = await getTranslations("Analytics.subpages");
  const keys = ["28", "90", ...(period.allowAll ? ["all"] : [])];
  return (
    <nav
      aria-label={t("period.label")}
      className="border-line-strong inline-flex overflow-hidden rounded-lg border"
    >
      {keys.map((k) => {
        const qs = new URLSearchParams({ ...keep, ...(k === "28" ? {} : { period: k }) });
        const s = qs.toString();
        const on = period.key === k;
        return (
          <Link
            key={k}
            href={s ? `${href}?${s}` : href}
            aria-current={on ? "page" : undefined}
            className={cx(
              "border-line text-small inline-flex h-8 items-center border-l px-3 whitespace-nowrap first:border-l-0 max-sm:h-10",
              on ? "bg-accent-soft text-accent-hover font-medium" : "bg-surface hover:bg-ground",
            )}
          >
            <span className="max-sm:hidden">{t(`period.${k}`)}</span>
            <span className="sm:hidden">{t(`period.short.${k}`)}</span>
          </Link>
        );
      })}
    </nav>
  );
}

/** What the numbers cover: "ostatnie 28 dni", "od pierwszego artykułu, 29 wrz". */
export async function periodText(period) {
  const t = await getTranslations("Analytics.subpages");
  const { longDay } = await numbers();
  return period.key === "all"
    ? t("periodText.all", { date: longDay(period.start) })
    : t(`periodText.${period.key}`);
}

/** "vs poprzednie 28 dni" for the KPI subs. */
export async function vsText(period) {
  const t = await getTranslations("Analytics.subpages");
  return period.prev ? t(`vs.${period.key}`) : null;
}

/** The page header: title, site, data freshness, the scope and period switches. */
export async function AnalyticsHeader({ site, data, page, keep = {}, actions }) {
  const base = await getTranslations("Analytics.subpages");
  // Before numbers there is no scope yet: the whole site is the default
  // (step 18), so the lead speaks of it (S21).
  const t = scoped(base, data?.scope ?? "site");
  const { longDay } = await numbers();
  const ready = data?.state === "ready";
  // Search Console only where the page shows its numbers (positions of
  // our articles), not on pages of GA numbers alone (F32).
  const usesGsc = page === "articles" || (page === "overview" && data?.scope === "ours");
  const fresh = ready
    ? usesGsc && data.gsc?.through
      ? t("through.both", { ga: longDay(data.gaThrough), gsc: longDay(data.gsc.through) })
      : t("through.ga", { ga: longDay(data.gaThrough) })
    : null;
  return (
    <PageHeader
      title={t(`titles.${page}`)}
      eyebrow={siteHost(site.url) || site.name}
      sub={
        <>
          {t(`leads.${page}`)}
          {fresh ? ` ${fresh}` : null}
        </>
      }
      actions={
        ready && !data.empty && data.period ? (
          <>
            {data.canSwitch ? (
              <ScopeSwitch
                label={base("scope.label")}
                items={["site", "ours"].map((k) => {
                  const qs = new URLSearchParams({
                    ...keep,
                    ...(data.period.key === "28" ? {} : { period: data.period.key }),
                    scope: k,
                  });
                  return {
                    key: k,
                    label: base(`scope.${k}`),
                    on: data.scope === k,
                    href: `${analyticsHref(site.id, page === "overview" ? "" : `/${page}`)}?${qs}`,
                  };
                })}
              />
            ) : null}
            <PeriodSwitch
              href={analyticsHref(site.id, page === "overview" ? "" : `/${page}`)}
              period={data.period}
              keep={data.canSwitch ? { ...keep, scope: data.scope } : keep}
            />
            {/* After the switches; its own row on the phone (S17). */}
            {actions ? <div className="max-sm:basis-full">{actions}</div> : null}
          </>
        ) : (
          actions
        )
      }
    />
  );
}

/**
 * What a subpage shows instead of numbers, or null when it has numbers:
 * the connect page (no GA4), a notice while connecting or after a
 * problem, "first numbers soon" during the first sync, and "after the first
 * article" when nothing is published.
 */
export async function AnalyticsGate({ site, data, page }) {
  if (data.state === "ready" && !data.empty) return null;
  const t = await getTranslations("Analytics.subpages");
  const header = <AnalyticsHeader site={site} data={data} page={page} />;
  // A plan without GA gets the plan notice, not a connect button that ends
  // in "not in your plan" after Google's consent screen (F15).
  if (data.state === "locked") {
    const ta = await getTranslations("Analytics");
    return (
      <>
        <AnalyticsHeader site={site} data={data} page="overview" />
        <Notice tone="info" action={<TextLink href="/app/billing">{ta("lockedLink")}</TextLink>}>
          {ta("locked")}
        </Notice>
      </>
    );
  }
  if (data.state === "none") {
    return (
      <>
        <AnalyticsHeader site={site} data={data} page="overview" />
        <ConnectGa site={site} />
      </>
    );
  }
  if (data.state === "setup") {
    const working = ["authorizing", "locating"].includes(data.conn?.status);
    return (
      <>
        <LiveRefresh active={working} />
        {header}
        <Notice
          tone={working ? "info" : "warn"}
          action={
            <TextLink href={`/app/sites/${site.id}/connections/analytics`}>
              {t("gate.openConnection")}
            </TextLink>
          }
        >
          {working ? t("gate.working") : t("gate.problem")}
        </Notice>
      </>
    );
  }
  if (data.state === "syncing") {
    return (
      <>
        <LiveRefresh active />
        {header}
        <EmptyState title={t("gate.syncingTitle")}>{t("gate.syncing")}</EmptyState>
      </>
    );
  }
  return (
    <>
      {header}
      <EmptyState title={t("gate.emptyTitle")}>{t("gate.empty")}</EmptyState>
    </>
  );
}

/** Bez GA4: the connect page (example + 3 steps). */
async function ConnectGa({ site }) {
  const t = await getTranslations("Analytics.subpages.connect");
  const configured = googleConfigured();
  const back = analyticsHref(site.id);
  const benefits = [
    { key: "readers", icon: BarChart3 },
    { key: "sources", icon: Compass },
    { key: "contact", icon: MousePointerClick },
    { key: "refresh", icon: RefreshCw },
  ];
  return (
    <>
      <section className="border-line grid overflow-hidden rounded-xl border lg:grid-cols-[1.1fr_1fr]">
        <div className="grid content-start gap-5 p-6 sm:p-7">
          <div className="grid gap-2">
            <h2 className="panel-title">{t("title")}</h2>
            <p className="text-muted text-sm leading-normal">{t("lead")}</p>
          </div>
          <ul className="grid gap-3.5">
            {benefits.map(({ key, icon: Icon }) => (
              <li key={key} className="flex gap-3">
                <Icon
                  size={18}
                  strokeWidth={2}
                  aria-hidden="true"
                  className="text-accent mt-0.5 flex-none"
                />
                <span className="grid gap-0.5">
                  <span className="text-sm font-medium">{t(`benefits.${key}.title`)}</span>
                  <span className="text-muted text-small leading-normal">
                    {t(`benefits.${key}.text`)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          {configured ? (
            <div className="grid justify-items-start gap-3">
              <ConnectGaLink siteId={site.id} back={back} />
              <a href={GA_SETUP_HELP} target="_blank" rel="noreferrer" className={ui.link}>
                {t("noGa")}
              </a>
              <p className="text-muted text-small">{t("readOnly")}</p>
            </div>
          ) : (
            <p className="text-muted text-small">{t("unavailable")}</p>
          )}
        </div>
        <figure className="bg-ground grid content-center gap-3 p-6 sm:p-7">
          <div className="bg-surface border-line grid gap-4 rounded-lg border p-4">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-semibold">{t("sample.title")}</span>
              <span className="text-muted text-small">{t("sample.period")}</span>
            </div>
            <div className="grid grid-cols-3 gap-3">
              {["views", "time", "contact"].map((k) => (
                <div key={k} className="grid gap-0.5">
                  <span className="text-muted text-xs">{t(`sample.${k}.label`)}</span>
                  <span className="text-base font-semibold tabular-nums">
                    {t(`sample.${k}.value`)}
                  </span>
                  <span className="text-muted text-xs">{t(`sample.${k}.sub`)}</span>
                </div>
              ))}
            </div>
            <SampleLine label={t("sample.chart")} />
          </div>
          <figcaption className="text-muted text-small">{t("sample.caption")}</figcaption>
        </figure>
      </section>
      <section className="grid gap-4">
        <h2 className="panel-title">{t("steps.title")}</h2>
        <ol className="grid gap-5 sm:grid-cols-3">
          {["login", "pick", "first"].map((k, i) => (
            <li key={k} className="flex gap-3">
              <span className="bg-accent-soft text-accent-hover grid size-7 flex-none place-items-center rounded-full text-sm font-semibold">
                {i + 1}
              </span>
              {/* content-start: a taller neighbour must not stretch the rows (S23). */}
              <span className="grid content-start gap-0.5">
                <span className="text-sm font-medium">{t(`steps.${k}.title`)}</span>
                <span className="text-muted text-small leading-normal">{t(`steps.${k}.text`)}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}

/** Illustration only: a month of daily views with weekend dips, flat. */
function SampleLine({ label }) {
  // Weekday highs and weekend dips, no trend: a sample must not promise
  // growth (F17).
  const v = [
    38, 41, 37, 42, 39, 24, 22, 40, 37, 42, 38, 41, 23, 25, 39, 42, 38, 40, 37, 24, 21, 41, 38, 43,
    39, 40, 25, 23,
  ];
  const max = 56;
  const x = (i) => 4 + (i * 392) / (v.length - 1);
  const y = (n) => 92 - (n / max) * 84;
  const pts = v.map((n, i) => `${x(i).toFixed(1)},${y(n).toFixed(1)}`).join(" ");
  return (
    <svg viewBox="0 0 400 96" className="block h-auto w-full" role="img" aria-label={label}>
      <polygon points={`4,92 ${pts} 396,92`} className="fill-accent-soft" />
      <polyline
        points={pts}
        fill="none"
        className="stroke-accent"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Horizontal bars: items { key, label, note?, value, display? }. The bar is
 * the value against the largest one (or `total`).
 */
export function BarList({ items, total, label, wide = false }) {
  const max = total ?? Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="grid gap-2.5" aria-label={label}>
      {items.map((it) => (
        <li
          key={it.key}
          className={cx(
            "grid items-center gap-3 text-sm max-sm:grid-cols-[minmax(0,1fr)_auto]",
            // `wide`: a full-width list with notes; its labels get room (S11).
            // A fixed value column, so every bar track ends at one x (F44).
            wide
              ? "grid-cols-[minmax(0,24rem)_minmax(0,1fr)_4.5rem]"
              : "grid-cols-[minmax(0,15rem)_minmax(0,1fr)_4.5rem]",
          )}
        >
          {/* On the phone a long note wraps instead of being cut (F34). */}
          <span className="min-w-0 truncate max-sm:whitespace-normal">
            {it.label}
            {it.note ? <span className="text-muted text-small ml-1.5">{it.note}</span> : null}
          </span>
          <span className="bg-ground h-2 overflow-hidden rounded-full max-sm:order-last max-sm:col-span-2">
            <span
              className="bg-accent block h-full rounded-full"
              style={{
                width: `${Math.max(it.value > 0 ? 2 : 0, Math.min(100, (it.value / max) * 100))}%`,
              }}
            />
          </span>
          <span className="text-right tabular-nums">{it.display ?? it.value}</span>
        </li>
      ))}
    </ul>
  );
}

/** A small line of weekly views (decorative; the numbers sit next to it). */
export function Sparkline({ values }) {
  if (!values?.length || values.every((v) => !v)) return <Dash />;
  const W = 96;
  const H = 24;
  const max = Math.max(1, ...values);
  const x = (i) => (values.length > 1 ? 1 + (i * (W - 2)) / (values.length - 1) : W / 2);
  const y = (v) => H - 2 - (v / max) * (H - 4);
  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-6 w-24" aria-hidden="true">
      <polyline
        points={pts}
        fill="none"
        className="stroke-accent"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** A change cell: "nowy" pill, an arrow with the percent, or a dash. */
export async function ChangeCell({ row }) {
  const t = await getTranslations("Analytics.subpages");
  if (row.isNew && row.change == null) return <Pill tone="info">{t("new")}</Pill>;
  const c = pctDelta(row.change);
  return c && !c.flat ? <Delta c={c} /> : <Dash />;
}

/**
 * An article title that opens its Analityka page, with a muted line under
 * it. A page of the site that isn't our article (whole-site scope, D181)
 * opens on the site instead, with its address under the title.
 */
export function ArticleTitle({ siteId, article, sub }) {
  const cls =
    "text-ink hover:text-accent-hover truncate font-medium underline-offset-4 hover:underline";
  if (article.isPage) {
    const showPath = article.title !== article.key;
    return (
      <span className="grid min-w-0 gap-0.5">
        {article.url ? (
          <a href={article.url} target="_blank" rel="noreferrer" className={cls}>
            {article.title}
          </a>
        ) : (
          <span className="truncate font-medium">{article.title}</span>
        )}
        {showPath ? <span className="text-muted text-small truncate">{article.key}</span> : null}
      </span>
    );
  }
  return (
    <span className="grid min-w-0 gap-0.5">
      <Link href={analyticsHref(siteId, `/articles/${article.id}`)} className={cls}>
        {article.title}
      </Link>
      {sub ? <span className="text-muted text-small truncate">{sub}</span> : null}
    </span>
  );
}

/** Weekly lines by channel (search, social, AI), with the numbers as a table for screen readers. */
export async function ChannelChart({ weeks: all, groups }) {
  const t = await getTranslations("Analytics.subpages.sources");
  const { num, day } = await numbers();
  // Complete weeks only: the running one would always look like a drop.
  const weeks = all.filter((w) => !w.partial);
  // Small multiples (S12): one line per channel on its own scale, so search
  // doesn't flatten the others; the number is the last full week.
  const W = 240;
  const H = 36;
  const x = (i) => (weeks.length > 1 ? (i * W) / (weeks.length - 1) : 0);
  return (
    <div className="grid gap-3">
      <ul className="grid gap-3">
        {groups.map((g) => {
          const max = Math.max(1, ...weeks.map((w) => w[g]));
          const y = (v) => 2 + (H - 4) * (1 - v / max);
          const pts = weeks.map((w, i) => `${x(i).toFixed(1)},${y(w[g]).toFixed(1)}`).join(" ");
          return (
            <li
              key={g}
              className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_6.5rem] items-center gap-3 text-sm"
            >
              <span className="min-w-0 leading-snug break-words">{t(`channel.${g}`)}</span>
              <svg
                viewBox={`0 0 ${W} ${H}`}
                preserveAspectRatio="none"
                className="block h-9 w-full"
                aria-hidden="true"
              >
                <polygon points={`0,${H} ${pts} ${W},${H}`} className="fill-accent-soft" />
                <polyline
                  points={pts}
                  fill="none"
                  className="stroke-accent"
                  strokeWidth="1.75"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
              <span className="text-right tabular-nums">{num(weeks.at(-1)?.[g] ?? 0)}</span>
            </li>
          );
        })}
      </ul>
      {weeks.length ? (
        <p className="text-muted text-small grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_6.5rem] gap-3">
          <span />
          <span className="flex justify-between">
            <span>{day(weeks[0].weekStart)}</span>
            <span>{day(weeks.at(-1).weekStart)}</span>
          </span>
          <span className="text-right">{t("lastWeek")}</span>
        </p>
      ) : null}
      {/* A table ignores width:1px, so the wrapper is what hides it (T1). */}
      <div className="sr-only">
        <table>
          <caption>{t("overTime")}</caption>
          <thead>
            <tr>
              <th scope="col">{t("week")}</th>
              {groups.map((g) => (
                <th key={g} scope="col">
                  {t(`channel.${g}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((w) => (
              <tr key={w.weekStart}>
                <th scope="row">{day(w.weekStart)}</th>
                {groups.map((g) => (
                  <td key={g}>{num(w[g])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Views by day of week and hour, Monday first; darker = more. */
export async function HourGrid({ grid }) {
  const t = await getTranslations("Analytics.subpages.readers");
  const days = t.raw("weekdays");
  // The phone gets 3-hour blocks: 8 columns fit 390px, so the evening
  // isn't cut off behind a sideways scroll (F11, T13).
  const binned = grid.map((row) =>
    Array.from({ length: 8 }, (_, b) => row.slice(b * 3, b * 3 + 3).reduce((a, v) => a + v, 0)),
  );
  return (
    // The whole width, with a legend for the shades (S13).
    <div className="grid gap-3">
      <HourTable
        rows={grid}
        days={days}
        className="max-sm:hidden"
        caption={t("hoursCaption")}
        dayLabel={t("day")}
        head={(h) => (h % 3 === 0 ? h : <span className="sr-only">{h}</span>)}
        title={(d, h, v) => t("cell", { day: days[d], hour: h, count: v })}
      />
      <HourTable
        rows={binned}
        days={days}
        className="sm:hidden"
        caption={t("hoursCaption")}
        dayLabel={t("day")}
        head={(b) => b * 3}
        title={(d, b, v) => t("cellRange", { day: days[d], from: b * 3, to: b * 3 + 2, count: v })}
      />
      <p className="text-muted text-small flex items-center gap-1.5" aria-hidden="true">
        {t("legendLess")}
        {[0.12, 0.34, 0.56, 0.78, 1].map((o) => (
          <span key={o} className="bg-accent size-3.5 rounded-[3px]" style={{ opacity: o }} />
        ))}
        {t("legendMore")}
      </p>
    </div>
  );
}

function HourTable({ rows, days, className, caption, dayLabel, head, title }) {
  const max = Math.max(1, ...rows.flat());
  return (
    <table
      className={cx("w-full table-fixed border-separate border-spacing-[3px] text-xs", className)}
    >
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          <th scope="col" className="w-9">
            <span className="sr-only">{dayLabel}</span>
          </th>
          {rows[0].map((_, h) => (
            <th key={h} scope="col" className="text-muted text-left font-normal">
              {head(h)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, d) => (
          <tr key={d}>
            <th scope="row" className="text-muted pr-2 text-left font-normal">
              {days[d]}
            </th>
            {row.map((v, h) => (
              <td
                key={h}
                title={title(d, h, v)}
                className="bg-accent h-6 rounded-[3px]"
                style={{ opacity: v ? 0.12 + 0.88 * (v / max) : 0.05 }}
              >
                <span className="sr-only">{v}</span>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A small muted note under a section ("Jak liczymy"). */
export function Note({ children, className }) {
  return (
    <p className={cx("text-muted text-small max-w-[70ch] leading-relaxed", className)}>
      {children}
    </p>
  );
}

/** Position in Google with the change since the 28 days before (lower is better). */
export function Position({ now, before, pos }) {
  if (now == null) return <Dash />;
  const d = before == null ? 0 : before - now;
  return (
    <span className="inline-flex items-center justify-end gap-1.5">
      {pos(now)}
      {Math.abs(d) >= 0.1 ? (
        <Delta c={{ text: pos(Math.abs(d)), good: d > 0, up: d > 0 }} className="text-xs" />
      ) : null}
    </span>
  );
}
