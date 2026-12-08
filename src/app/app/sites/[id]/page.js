// Przegląd (dashboard, ux-plan §3.1, M5 step 6c, D68): status strip, short
// topic map, keyword scatter, last 5 log entries, phrases for the
// customer's pages and an honest "Wkrótce" box. Until the site is set up
// (connected, profile approved, first plan) a three-step checklist takes
// the panels' place. Connection details live on ./connections/wordpress.
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Check, Info } from "lucide-react";
import {
  ButtonLink,
  Dash,
  EmptyState,
  KpiStrip,
  PageHeader,
  PageSkeleton,
  Panel,
  ProgressSteps,
  StateTag,
  TextLink,
  ui,
} from "@/components/ui.js";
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
import { firstWaiting } from "@/lib/waiting.js";
import { briefProgress, planProgress, progressProps } from "@/lib/progress.js";
import { queuedTopUpSince } from "@/jobs/live.js";

// Topic states → the four groups of the map (DESIGN.md status colours).
const GROUP_OF = {
  published: "published",
  review: "review",
  approved: "upcoming",
  writing: "upcoming",
  pending: "review",
  planned: "upcoming",
  reserve: "reserve",
};
// A group's state in the overview table: the most urgent of its topics.
const GROUP_ORDER = ["review", "upcoming", "published", "reserve"];
const GROUP_DOT = { review: "check", upcoming: "progress", published: "ok", reserve: "empty" };
const MAP_CLUSTERS = 6;
const MONEY_ROWS = 5;

export default async function SitePage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-page grid w-full content-start gap-8">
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

  const [briefVersion, briefRun, runs, map, overview, shell] = await Promise.all([
    getLatestVersion(site.id),
    getLatestRun(site.id),
    latestRuns(site.id, 5),
    getTopicMap(site.id),
    getOverview(site.id),
    getShellData(),
  ]);
  // What waits for the customer (J.1, F1): one figure, one primary action.
  const shellSite = shell.sites.find((s) => s.id === site.id);
  const waiting = shellSite?.waiting ?? null;
  const todo = firstWaiting(waiting);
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
        eyebrow={siteHost(site.url) || site.name}
        actions={
          setup ? null : (
            <>
              {todo ? (
                // Connecting comes first: nothing is published without it.
                <ButtonLink
                  href={`${base}${todo.path}`}
                  variant={status === "pending" ? undefined : "primary"}
                >
                  {to(`actions.waiting.${todo.kind}`, { count: todo.count })}
                </ButtonLink>
              ) : (
                <ButtonLink href={`${base}/calendar`}>{to("actions.calendar")}</ButtonLink>
              )}
              {status === "pending" ? (
                <ButtonLink href={`${base}/connections/wordpress`} variant="primary">
                  {to("actions.connect")}
                </ButtonLink>
              ) : null}
            </>
          )
        }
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
          <StatusStrip
            site={site}
            base={base}
            overview={overview}
            usage={shellSite?.usage}
            waiting={waiting}
            todo={todo}
            groups={map.filter((c) => c.id).length}
            to={to}
            format={format}
          />
          <ShortTopicMap map={map} base={base} planSteps={planSteps} to={to} format={format} />
          <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <RecentActivity site={site} base={base} to={to} isAdmin={isAdmin} />
            <Panel title={to("soon.title")}>
              <EmptyState title={to("soon.empty")}>{to("soon.text")}</EmptyState>
            </Panel>
          </div>
          <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <Panel
              title={to("chart.title")}
              context={to("chart.context", { count: overview.chart.length })}
              actions={<TextLink href={`${base}/keywords`}>{to("chart.table")}</TextLink>}
            >
              <KeywordChart rows={overview.chart} />
            </Panel>
            <MoneyPhrases site={site} base={base} to={to} format={format} />
          </div>
        </>
      )}
    </>
  );
}

function StatusStrip({ site, base, overview, usage, waiting, todo, groups, to, format }) {
  const num = (v) => format.number(v, { useGrouping: "always" });
  const next = overview.next;
  const valueLink = "underline-offset-4 hover:underline";
  // "1 artykuł · 3 tematy do akceptacji": what the figure is made of.
  const parts = ["articles", "topics", "materials"]
    .filter((k) => waiting?.[k])
    .map((k) => to(`strip.waitingParts.${k}`, { count: waiting[k] }));
  const items = [
    {
      key: "waiting",
      label: to("strip.waiting"),
      tone: todo ? "warn" : undefined,
      value: todo ? (
        <Link href={`${base}${todo.path}`} className={valueLink}>
          {num(waiting.total)}
        </Link>
      ) : (
        "0"
      ),
      sub: todo ? parts.join(" · ") : to("strip.nothingWaiting"),
    },
    {
      key: "next",
      label: to("strip.next"),
      value: next ? (
        <Link href={`${base}/calendar/${next.itemId}`} className={valueLink} title={next.title}>
          {format.dateTime(next.at, { day: "numeric", month: "short", timeZone: site.timezone })}
        </Link>
      ) : (
        <Dash />
      ),
      sub: next
        ? format.dateTime(next.at, {
            weekday: "long",
            hour: "2-digit",
            minute: "2-digit",
            timeZone: site.timezone,
          })
        : waiting?.topics
          ? to("strip.nextAfterApproval")
          : to("strip.noNext"),
    },
    {
      key: "published",
      label: to("strip.publishedLabel"),
      value: num(overview.publishedThisMonth),
      suffix: usage ? `/ ${num(usage.articlesAllowed)}` : null,
      meter: usage?.articlesAllowed
        ? (overview.publishedThisMonth / usage.articlesAllowed) * 100
        : null,
    },
    {
      key: "covered",
      label: (
        <span className="inline-flex items-center gap-1">
          {to("strip.covered")}
          <CoveredHint to={to} />
        </span>
      ),
      value: num(overview.coveredVolume),
      sub: to("strip.coveredSub", { count: groups }),
    },
  ];
  return <KpiStrip items={items} label={to("strip.label")} />;
}

function CoveredHint({ to }) {
  return (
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
  );
}

async function ShortTopicMap({ map, base, planSteps, to, format }) {
  const num = (v) => format.number(v ?? 0, { useGrouping: "always" });
  const clusters = map.filter((c) => c.id);
  const shown = clusters.slice(0, MAP_CLUSTERS);
  const groupOf = (c) => {
    const present = new Set(c.topics.map((tp) => GROUP_OF[tp.state]).filter(Boolean));
    return GROUP_ORDER.find((g) => present.has(g)) ?? null;
  };
  return (
    <Panel
      title={to("map.title")}
      context={to("map.context", { count: clusters.length })}
      actions={
        <TextLink href={`${base}/topics`}>
          {clusters.length > shown.length
            ? to("map.allCount", { count: clusters.length })
            : to("map.all")}
        </TextLink>
      }
      padded={false}
    >
      {planSteps ? <ProgressSteps className="max-w-md" {...planSteps} /> : null}
      {!shown.length ? (
        <EmptyState compact>{to("map.empty")}</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className={`${ui.table} table-stack`}>
            <thead>
              <tr>
                <th className={ui.th}>{to("map.col.group")}</th>
                <th className={ui.th}>{to("map.col.pillar")}</th>
                <th className={`${ui.th} ${ui.num}`}>{to("map.col.volume")}</th>
                <th className={`${ui.th} ${ui.num}`}>{to("map.col.articles")}</th>
                <th className={ui.th}>{to("map.col.state")}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => {
                const topics = c.topics.filter((tp) => GROUP_OF[tp.state]);
                const published = topics.filter((tp) => tp.state === "published").length;
                const g = groupOf(c);
                return (
                  <tr key={c.id}>
                    <td className={`${ui.td} font-medium`} data-cell="main">
                      {c.name}
                    </td>
                    <td className={`${ui.td} text-muted max-sm:basis-full`}>
                      {c.pillarKeyword ?? <Dash />}
                    </td>
                    <td className={`${ui.td} ${ui.num}`} data-label={to("map.col.volume")}>
                      {num(c.totalVolume)}
                    </td>
                    <td className={`${ui.td} ${ui.num}`} data-label={to("map.col.articles")}>
                      {topics.length ? (
                        to("map.articles", { published, count: topics.length })
                      ) : (
                        <Dash />
                      )}
                    </td>
                    <td className={ui.td}>
                      {g ? (
                        <StateTag status={GROUP_DOT[g]}>{to(`map.state.${g}`)}</StateTag>
                      ) : (
                        <span className="text-muted text-[0.8125rem]">
                          {to("map.state.planning")}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

async function RecentActivity({ site, base, to, isAdmin }) {
  const ta = await getTranslations("Activity");
  const events = await listEvents(site.id, { limit: 5 });
  return (
    <Panel
      title={ta("title")}
      context={to("activity.context")}
      actions={<TextLink href={`${base}/activity`}>{to("activity.all")}</TextLink>}
    >
      {events.length ? (
        <ActivityList site={site} events={events} isAdmin={isAdmin} />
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
  const num = (v) =>
    v == null ? <Dash label={tk("noData")} /> : format.number(v, { useGrouping: "always" });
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
        <p className="text-sm">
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
