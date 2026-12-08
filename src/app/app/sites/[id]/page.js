// Przegląd (dashboard, ux-plan §3.1, M5 step 6c, D68): status strip, short
// topic map, keyword scatter, last 5 log entries, phrases for the
// customer's pages and an honest "Wkrótce" box. Until the site is set up
// (connected, profile approved, first plan) a three-step checklist takes
// the panels' place. Connection details live on ./connections/wordpress.
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Check, ChevronRight, Info } from "lucide-react";
import { PageHeader, PageSkeleton, Panel, ProgressSteps, TextLink, ui } from "@/components/ui.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite, siteHost } from "@/lib/sites.js";
import { getShellData } from "@/lib/shell.js";
import { StartBriefButton } from "@/components/app/brief-forms.js";
import { ActivityList } from "@/components/app/activity-list.js";
import { ConnectionNotice } from "@/components/app/connection-notice.js";
import { PluginUpdateNotice } from "@/components/app/plugin-update-notice.js";
import { KeywordChart } from "@/components/app/keyword-chart.js";
import { LiveRefresh } from "@/components/app/live-refresh.js";
import {
  ACTIVE_STATUSES as BRIEF_ACTIVE,
  getLatestRun,
  getLatestVersion,
} from "@/lib/brief/runs.js";
import { ACTIVE_STATUSES as PLAN_ACTIVE, latestRuns } from "@/lib/planning/runs.js";
import { getTopicMap, listMoneyPagePhrases } from "@/lib/planning/topic-map.js";
import { getOverview } from "@/lib/overview.js";
import { listEvents } from "@/lib/events.js";
import { briefProgress, planProgress, progressProps } from "@/lib/progress.js";
import { queuedTopUpSince } from "@/jobs/live.js";

// Topic states → the four colours of the map's segments (DESIGN.md).
const GROUP_OF = {
  published: "published",
  review: "review",
  approved: "upcoming",
  writing: "upcoming",
  planned: "upcoming",
  reserve: "reserve",
};
const GROUPS = ["published", "review", "upcoming", "reserve"];
const GROUP_BG = {
  published: "bg-status-published",
  review: "bg-status-review",
  upcoming: "bg-status-upcoming",
  reserve: "bg-status-reserve",
};
const MAP_CLUSTERS = 6;
const MONEY_ROWS = 5;

export default async function SitePage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-page grid w-full content-start gap-5">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Site params={params} />
      </Suspense>
    </div>
  );
}

async function Site({ params }) {
  const { id } = await params;
  const { user, customerId, scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const t = await getTranslations("Sites");
  const to = await getTranslations("Overview");
  const tp = await getTranslations("Progress");
  const format = await getFormatter();
  const isAdmin = user.role === "admin";
  const live = site.connectionStatus === "connected" || site.connectionStatus === "stale";
  const hasBrief = Boolean(site.activeBriefVersionId);

  const [briefVersion, briefRun, runs, map, overview] = await Promise.all([
    getLatestVersion(site.id),
    getLatestRun(site.id),
    latestRuns(site.id, 5),
    getTopicMap(site.id),
    getOverview(site.id),
  ]);
  const briefBusy = Boolean(briefRun && BRIEF_ACTIVE.includes(briefRun.status));
  const planRun = runs.find((r) => r.mode !== "manual" && PLAN_ACTIVE.includes(r.status));
  const topUpSince = hasBrief && !planRun ? await queuedTopUpSince(site.id) : null;
  const planning = Boolean(planRun || topUpSince);
  const planSteps = planning
    ? progressProps(tp, planProgress(planRun ?? null), planRun?.updatedAt ?? topUpSince)
    : null;

  const status = ["connected", "stale", "pending", "disconnected"].includes(site.connectionStatus)
    ? site.connectionStatus
    : "pending";
  const base = `/app/sites/${site.id}`;
  const hasPlan = map.length > 0 || overview.bank.length > 0;
  const setup = !hasBrief || !hasPlan;

  return (
    <>
      <LiveRefresh active={briefBusy || planning} />
      <PageHeader
        title={t("overview.title")}
        sub={t("overview.sub", {
          host: siteHost(site.url) || site.name,
          status: t(`status.${status}`),
        })}
      />
      {status === "stale" || status === "disconnected" || (status === "pending" && !setup) ? (
        <ConnectionNotice
          site={site}
          status={status}
          where="overview"
          detailsHref={`${base}/connections/wordpress`}
        />
      ) : null}
      {status === "connected" ? (
        <PluginUpdateNotice
          site={site}
          where="overview"
          detailsHref={`${base}/connections/wordpress`}
        />
      ) : null}

      {setup ? (
        <SetupChecklist
          site={site}
          base={base}
          live={live}
          isAdmin={isAdmin}
          briefVersion={briefVersion}
          briefRun={briefBusy ? briefRun : null}
          planSteps={planSteps}
          hasPlan={hasPlan}
          t={t}
          to={to}
          tp={tp}
        />
      ) : (
        <>
          <StatusStrip site={site} base={base} overview={overview} to={to} format={format} />
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
            <div className="grid min-w-0 gap-4">
              <ShortTopicMap map={map} base={base} planSteps={planSteps} to={to} format={format} />
              <RecentActivity site={site} base={base} to={to} />
            </div>
            <div className="grid min-w-0 gap-4">
              <Panel
                title={to("chart.title")}
                context={to("chart.context", { count: overview.chart.length })}
              >
                <KeywordChart rows={overview.chart} />
                <TextLink href={`${base}/keywords`}>{to("chart.table")}</TextLink>
              </Panel>
              <MoneyPhrases site={site} base={base} to={to} format={format} />
              <section className="border-line bg-surface grid gap-1.5 rounded-lg border p-4">
                <h2 className="panel-title">{to("soon.title")}</h2>
                <p className="text-muted text-[0.8125rem]">{to("soon.text")}</p>
              </section>
            </div>
          </div>
        </>
      )}
    </>
  );
}

async function StatusStrip({ site, base, overview, to, format }) {
  const shell = await getShellData();
  const usage = shell.sites.find((s) => s.id === site.id)?.usage;
  const month = format.dateTime(new Date(), { month: "long", timeZone: site.timezone });
  const num = (v) => format.number(v, { useGrouping: "always" });
  const next = overview.next;
  const cell = "grid content-start gap-0.5 px-4 py-3";
  const plain = `${cell} bg-surface`;
  const small = "text-muted text-xs";
  return (
    <section
      aria-label={to("strip.label")}
      className="border-line bg-line grid gap-px overflow-hidden rounded-lg border sm:grid-cols-2 lg:grid-cols-5 [&>*:last-child]:sm:col-span-2 [&>*:last-child]:lg:col-span-1"
    >
      {overview.waiting > 0 ? (
        <Link
          href={`${base}/articles?tab=review`}
          className={`${cell} bg-warn-soft hover:brightness-[0.97]`}
        >
          <span className={small}>{to("strip.waiting")}</span>
          <span className="text-warn inline-flex items-center gap-1 text-[0.9375rem] font-semibold">
            {to("strip.waitingCount", { count: overview.waiting })}
            <ChevronRight className="size-4" aria-hidden="true" />
          </span>
        </Link>
      ) : (
        <div className={plain}>
          <span className={small}>{to("strip.waiting")}</span>
          <span className="text-[0.9375rem] font-semibold">{to("strip.nothingWaiting")}</span>
        </div>
      )}
      <div className={plain}>
        <span className={small}>{to("strip.next")}</span>
        {next ? (
          <Link
            href={`${base}/calendar/${next.itemId}`}
            className="hover:text-accent-hover text-[0.9375rem] font-semibold underline-offset-2 hover:underline"
            title={next.title}
          >
            {format.dateTime(next.at, {
              weekday: "short",
              day: "numeric",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
              timeZone: site.timezone,
            })}
          </Link>
        ) : (
          <span className="text-[0.9375rem] font-semibold">{to("strip.noNext")}</span>
        )}
      </div>
      <div className={plain}>
        <span className={`${small} first-letter:uppercase`}>{month}</span>
        <span className="text-[0.9375rem] font-semibold">
          {usage
            ? to("strip.published", {
                count: overview.publishedThisMonth,
                allowed: usage.articlesAllowed,
              })
            : to("strip.publishedOnly", { count: overview.publishedThisMonth })}
        </span>
      </div>
      <div className={plain}>
        <span className={`${small} inline-flex items-center gap-1`}>
          {to("strip.covered")}
          <span className="group relative inline-flex">
            <span
              tabIndex={0}
              aria-describedby="covered-hint"
              className="text-muted hover:text-ink focus-visible:text-ink inline-flex rounded-sm"
            >
              <Info className="size-3.5" aria-hidden="true" />
              <span className="sr-only">{to("strip.coveredHelp")}</span>
            </span>
            <span
              id="covered-hint"
              role="tooltip"
              className="border-line bg-surface text-ink shadow-float pointer-events-none absolute top-5 left-1/2 z-20 hidden w-60 -translate-x-1/2 rounded-md border px-3 py-2 text-xs font-normal group-focus-within:block group-hover:block"
            >
              {to("strip.coveredHint")}
            </span>
          </span>
        </span>
        <span className="text-[0.9375rem] font-semibold">
          {to("strip.coveredValue", { volume: num(overview.coveredVolume) })}
        </span>
      </div>
      <div className={plain}>
        <span className={small}>{to("strip.revisions", { month })}</span>
        <span className="text-[0.9375rem] font-semibold">
          {usage
            ? to("strip.revisionsValue", {
                used: usage.revisions,
                allowed: usage.revisionsAllowed,
              })
            : "—"}
        </span>
      </div>
    </section>
  );
}

async function ShortTopicMap({ map, base, planSteps, to, format }) {
  const tm = await getTranslations("TopicMap");
  const num = (v) => format.number(v ?? 0, { useGrouping: "always" });
  const clusters = map.filter((c) => c.id);
  const shown = clusters.slice(0, MAP_CLUSTERS);
  const topicsOf = (c) => c.topics.filter((tp) => GROUP_OF[tp.state]);
  const present = new Set(shown.flatMap((c) => topicsOf(c).map((tp) => GROUP_OF[tp.state])));
  return (
    <Panel
      title={to("map.title")}
      context={to("map.context", { count: clusters.length })}
      actions={<TextLink href={`${base}/topics`}>{to("map.all")}</TextLink>}
      padded={false}
    >
      {planSteps ? (
        <div className="border-line border-b px-4 py-3">
          <ProgressSteps {...planSteps} />
        </div>
      ) : null}
      {!shown.length ? <p className="text-muted px-4 py-3.5 text-sm">{to("map.empty")}</p> : null}
      <ul>
        {shown.map((c) => {
          const topics = topicsOf(c);
          const published = topics.filter((tp) => tp.state === "published").length;
          return (
            <li key={c.id} className="border-line grid gap-2 border-b px-4 py-3.5 last:border-b-0">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                <h3 className="text-sm font-semibold">{c.name}</h3>
                {c.pillarKeyword ? (
                  <span className="text-muted text-xs">
                    {to("map.pillar", {
                      keyword: c.pillarKeyword,
                      volume: c.pillarVolume == null ? "—" : num(c.pillarVolume),
                    })}
                  </span>
                ) : null}
                <span className="text-muted ml-auto text-xs tabular-nums">
                  {to("map.group", {
                    volume: num(c.totalVolume),
                    published,
                    count: topics.length,
                  })}
                </span>
              </div>
              {topics.length ? (
                <>
                  <div
                    className="flex h-2 gap-0.5"
                    role="img"
                    aria-label={GROUPS.map((g) => {
                      const n = topics.filter((tp) => GROUP_OF[tp.state] === g).length;
                      return n ? `${to(`map.legend.${g}`)}: ${n}` : null;
                    })
                      .filter(Boolean)
                      .join(", ")}
                  >
                    {topics.map((tp) => (
                      <span
                        key={tp.id}
                        className={`min-w-1.5 flex-1 rounded-full ${GROUP_BG[GROUP_OF[tp.state]]}`}
                      />
                    ))}
                  </div>
                  <ul className="flex flex-wrap gap-1.5">
                    {topics.map((tp) => (
                      <li key={tp.id}>
                        <Link
                          href={`${base}/calendar/${tp.id}`}
                          className="border-line hover:bg-ground inline-flex max-w-72 items-center gap-1.5 rounded-[5px] border px-2 py-0.5 text-xs"
                        >
                          <span
                            className={`size-2 shrink-0 rounded-full ${GROUP_BG[GROUP_OF[tp.state]]}`}
                            aria-hidden="true"
                          />
                          <span className="truncate">{tp.title}</span>
                          <span className="sr-only">({tm(`state.${tp.state}`)})</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="text-muted text-sm">{to("map.planning")}</p>
              )}
            </li>
          );
        })}
      </ul>
      {clusters.length > shown.length ? (
        <p className="border-line border-t px-4 py-2.5 text-sm">
          <TextLink href={`${base}/topics`}>
            {to("map.more", { count: clusters.length - shown.length })}
          </TextLink>
        </p>
      ) : null}
      {present.size ? (
        <ul className="border-line text-muted flex flex-wrap gap-x-4 gap-y-1 border-t px-4 py-2.5 text-xs">
          {GROUPS.filter((g) => present.has(g)).map((g) => (
            <li key={g} className="flex items-center gap-1.5">
              <span className={`size-2 rounded-sm ${GROUP_BG[g]}`} aria-hidden="true" />
              {to(`map.legend.${g}`)}
            </li>
          ))}
        </ul>
      ) : null}
    </Panel>
  );
}

async function RecentActivity({ site, base, to }) {
  const ta = await getTranslations("Activity");
  const events = await listEvents(site.id, { limit: 5 });
  return (
    <Panel
      title={ta("title")}
      context={to("activity.context")}
      actions={<TextLink href={`${base}/activity`}>{to("activity.all")}</TextLink>}
    >
      {events.length ? (
        <ActivityList site={site} events={events} />
      ) : (
        <p className="text-muted text-sm">{ta("empty")}</p>
      )}
    </Panel>
  );
}

async function MoneyPhrases({ site, base, to, format }) {
  const phrases = await listMoneyPagePhrases(site.id);
  if (!phrases.length) return null;
  const tm = await getTranslations("TopicMap");
  const tk = await getTranslations("Keywords");
  const num = (v) => (v == null ? tk("noData") : format.number(v, { useGrouping: "always" }));
  return (
    <Panel title={tm("money.title")} context={to("money.context")} padded={false}>
      <table className={ui.table}>
        <thead>
          <tr>
            <th className={ui.th}>{tk("col.keyword")}</th>
            <th className={`${ui.th} ${ui.num}`}>{to("money.volume")}</th>
            <th className={ui.th}>{tm("money.page")}</th>
          </tr>
        </thead>
        <tbody>
          {phrases.slice(0, MONEY_ROWS).map((p) => (
            <tr key={p.id}>
              <td className={ui.td}>{p.keyword}</td>
              <td className={`${ui.td} ${ui.num}`}>{num(p.searchVolume)}</td>
              <td className={`${ui.td} max-w-36 truncate`}>
                <a
                  href={p.moneyPage}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-accent-hover underline-offset-2 hover:underline"
                >
                  {p.moneyPage.replace(/^https?:\/\/(www\.)?[^/]+/, "") || "/"}
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {phrases.length > MONEY_ROWS ? (
        <p className="border-line border-t px-4 py-2.5 text-sm">
          <TextLink href={`${base}/topics`}>
            {to("money.more", { count: phrases.length - MONEY_ROWS })}
          </TextLink>
        </p>
      ) : null}
    </Panel>
  );
}

function SetupChecklist({
  site,
  base,
  live,
  isAdmin,
  briefVersion,
  briefRun,
  planSteps,
  hasPlan,
  t,
  to,
  tp,
}) {
  const briefApproved = Boolean(site.activeBriefVersionId && briefVersion?.status !== "draft");
  const steps = [
    { key: "connect", done: live },
    { key: "profile", done: briefApproved },
    { key: "plan", done: hasPlan },
  ];
  const current = steps.findIndex((s) => !s.done);
  const doneCount = steps.filter((s) => s.done).length;

  function body(key) {
    if (key === "connect") {
      return live ? null : (
        <TextLink href={`${base}/connections/wordpress`}>{to("setup.connect.action")}</TextLink>
      );
    }
    if (key === "profile") {
      if (briefRun) {
        return (
          <ProgressSteps
            className="max-w-md"
            {...progressProps(tp, briefProgress(briefRun), briefRun.updatedAt)}
          />
        );
      }
      if (briefApproved) {
        return <TextLink href={`${base}/brief`}>{t("brief.open")}</TextLink>;
      }
      if (briefVersion) {
        return (
          <div className="grid gap-2">
            <p className="text-warn text-sm font-medium">{t("brief.state.draft")}</p>
            <TextLink href={`${base}/brief`}>{t("brief.open")}</TextLink>
          </div>
        );
      }
      if (live || isAdmin) {
        return (
          <div>
            <StartBriefButton
              siteId={site.id}
              label={live ? t("brief.start") : t("brief.adminStart")}
              asLink={!live}
            />
          </div>
        );
      }
      return <p className="text-muted text-sm">{t("brief.connectFirst")}</p>;
    }
    if (planSteps) return <ProgressSteps className="max-w-md" {...planSteps} />;
    if (hasPlan || briefApproved) {
      return <TextLink href={`${base}/calendar`}>{t("calendar.open")}</TextLink>;
    }
    return <p className="text-muted text-sm">{to("setup.plan.waiting")}</p>;
  }

  return (
    <Panel
      title={to("setup.title")}
      context={to("setup.progress", { done: doneCount, count: steps.length })}
    >
      <p className="text-muted text-sm">{to("setup.lead")}</p>
      <ol className="grid">
        {steps.map((s, i) => (
          <li
            key={s.key}
            aria-current={i === current ? "step" : undefined}
            className="border-line grid grid-cols-[28px_minmax(0,1fr)] gap-x-3 gap-y-2 border-t py-3.5 first:border-t-0"
          >
            <span
              className={`grid size-7 place-items-center rounded-full text-xs font-semibold ${
                s.done
                  ? "bg-ok-soft text-ok"
                  : i === current
                    ? "bg-accent text-white"
                    : "bg-neutral-soft text-muted"
              }`}
            >
              {s.done ? <Check className="size-4" aria-hidden="true" /> : i + 1}
              {s.done ? <span className="sr-only">{to("setup.done")}</span> : null}
            </span>
            <div className="grid gap-1.5">
              <p className={`font-semibold ${i > current && current >= 0 ? "text-muted" : ""}`}>
                {to(`setup.${s.key}.title`)}
              </p>
              <p className="text-muted text-sm">{to(`setup.${s.key}.lead`)}</p>
              {body(s.key)}
            </div>
          </li>
        ))}
      </ol>
    </Panel>
  );
}
