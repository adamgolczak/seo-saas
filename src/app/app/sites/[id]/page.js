// Przegląd (dashboard, ux-plan §3.1, M5 step 6c, D68): status strip, short
// topic map, last 5 log entries and phrases for the customer's pages. The
// keyword scatter lives on Słowa kluczowe only (D147, F14); the "Wkrótce"
// box for Search Console is gone until the data exists (F15). Until the site is set up
// (connected, profile approved, first plan) a three-step checklist takes
// the panels' place. Connection details live on ./connections/wordpress.
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Check } from "lucide-react";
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
import { ConnectionNotice, sitePublishes } from "@/components/app/connection-notice.js";
import { PluginUpdateNotice } from "@/components/app/plugin-update-notice.js";
import { LiveRefresh } from "@/components/app/live-refresh.js";
import { InfoTip, WithInfo } from "@/components/app/info-tip.js";
import {
  ACTIVE_STATUSES as BRIEF_ACTIVE,
  getLatestRun,
  getLatestVersion,
} from "@/lib/brief/runs.js";
import { ACTIVE_STATUSES as PLAN_ACTIVE, latestRuns } from "@/lib/planning/runs.js";
import { clusterAnchor, getTopicMap, listMoneyPagePhrases } from "@/lib/planning/topic-map.js";
import { getOverview } from "@/lib/overview.js";
import { overviewResults } from "@/lib/ranks/results.js";
import { CHECK_DEPTH } from "@/lib/ranks/constants.js";
import { listEvents } from "@/lib/events.js";
import { firstWaiting } from "@/lib/waiting.js";
import { briefProgress, planProgress, progressProps } from "@/lib/progress.js";
import { queuedTopUpSince } from "@/jobs/live.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("overview");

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
// Map rows stay neutral (F4): the "Czeka na Ciebie" figure carries the amber.
const GROUP_DOT = { review: "progress", upcoming: "progress", published: "ok", reserve: "empty" };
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

  const [briefVersion, briefRun, runs, map, overview, shell, phrases, results] = await Promise.all([
    getLatestVersion(site.id),
    getLatestRun(site.id),
    latestRuns(site.id, 5),
    getTopicMap(site.id),
    getOverview(site.id),
    getShellData(),
    listMoneyPagePhrases(site.id),
    overviewResults(site),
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
          // One button, only when something waits (F18): the sidebar already
          // links to Kalendarz. While the site isn't connected, the notice
          // below holds the filled "Połącz WordPress", so this one is outline.
          !setup && todo ? (
            <ButtonLink
              href={`${base}${todo.path}`}
              variant={status === "pending" ? "secondary" : "primary"}
            >
              {to(`actions.waiting.${todo.kind}`, { count: todo.count })}
            </ButtonLink>
          ) : null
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
        <div className={ui.sections}>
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
          {results ? <ResultsSummary results={results} base={base} format={format} /> : null}
          {phrases.length ? (
            <div className="grid items-start gap-x-12 gap-y-12 max-sm:gap-y-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <RecentActivity site={site} base={base} to={to} isAdmin={isAdmin} />
              <MoneyPhrases phrases={phrases} base={base} to={to} format={format} />
            </div>
          ) : (
            <RecentActivity site={site} base={base} to={to} isAdmin={isAdmin} />
          )}
        </div>
      )}
    </>
  );
}

function StatusStrip({ site, base, overview, usage, waiting, todo, groups, to, format }) {
  const num = (v) => format.number(v, { useGrouping: "always" });
  const next = overview.next;
  // "1 artykuł · 3 tematy do akceptacji": what the figure is made of.
  const parts = ["articles", "topics", "materials"]
    .filter((k) => waiting?.[k])
    .map((k) => to(`strip.waitingParts.${k}`, { count: waiting[k] }));
  const items = [
    {
      key: "waiting",
      label: to("strip.waiting"),
      tone: todo ? "warn" : undefined,
      value: todo ? num(waiting.total) : "0",
      href: todo ? `${base}${todo.path}` : null,
      sub: todo ? parts.join(" · ") : to("strip.nothingWaiting"),
    },
    {
      key: "next",
      label: to("strip.next"),
      // D154: a date, but no promise while WordPress isn't connected.
      tone: next && !sitePublishes(site) ? "warn" : undefined,
      value: next ? (
        format.dateTime(next.at, { day: "numeric", month: "short", timeZone: site.timezone })
      ) : (
        <Dash />
      ),
      href: next ? `${base}/calendar/${next.itemId}` : null,
      linkTitle: next?.title,
      sub:
        next && !sitePublishes(site)
          ? to("strip.nextBlocked")
          : next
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

/**
 * "Wyniki w Google" (D165), under the topic map: the few progress numbers, each against the
 * start, and a link to Wyniki. Phrases the site shows for lead (they move
 * first), then the top 10, then our tracked phrases in the top 30.
 */
async function ResultsSummary({ results, base, format }) {
  const t = await getTranslations("Results");
  const num = (v) => format.number(v ?? 0, { useGrouping: "always" });
  const { baseline, latest, firstCheck, latestCheck } = results;
  const vs = (now, then, same) => {
    if (same || now == null || then == null) return null;
    const d = now - then;
    return d === 0
      ? t("kpi.sameAsStart")
      : t("kpi.vsStart", {
          start: num(then),
          delta: format.number(d, { signDisplay: "always", useGrouping: "always" }),
        });
  };
  const snapSame = !baseline || !latest || baseline.at.getTime() === latest.at.getTime();
  const checkSame = !firstCheck || !latestCheck || firstCheck.id === latestCheck.id;
  const items = [
    latest && {
      key: "shows",
      label: t("kpi.shows"),
      value: num(latest.totalCount),
      sub: vs(latest.totalCount, baseline?.totalCount, snapSame),
    },
    latest && {
      key: "top10",
      label: t("kpi.top10"),
      value: num(latest.top10),
      sub: vs(latest.top10, baseline?.top10, snapSame),
    },
    latestCheck && {
      key: "tracked30",
      label: t("kpi.tracked30", { depth: CHECK_DEPTH }),
      value: num(latestCheck.top30),
      suffix: t("kpi.of", { total: num(latestCheck.total) }),
      sub: vs(latestCheck.top30, firstCheck?.top30, checkSame),
    },
  ].filter(Boolean);
  const lastAt = [latest?.at, latestCheck?.at].filter(Boolean).sort((a, b) => b - a)[0];
  return (
    <Panel
      title={t("overview.title")}
      context={
        lastAt
          ? t("overview.context", {
              date: format.dateTime(lastAt, { day: "numeric", month: "long" }),
            })
          : null
      }
      actions={<TextLink href={`${base}/results`}>{t("overview.all")}</TextLink>}
      padded={false}
    >
      <KpiStrip items={items} label={t("kpi.label")} />
    </Panel>
  );
}

function CoveredHint({ to }) {
  return <InfoTip label={to("strip.coveredHelp")}>{to("strip.coveredHint")}</InfoTip>;
}

async function ShortTopicMap({ map, base, planSteps, to, format }) {
  const tk = await getTranslations("Keywords");
  const info = (text, key, labelKey = "label") => (
    <WithInfo text={text} label={tk(`info.${labelKey}`, { column: text })}>
      {tk(`info.${key}`)}
    </WithInfo>
  );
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
                <th className={ui.th}>{info(to("map.col.group"), "cluster", "what")}</th>
                <th className={ui.th}>{info(to("map.col.pillar"), "pillar", "what")}</th>
                <th className={`${ui.th} ${ui.num}`}>
                  {info(to("map.col.volume"), "groupVolume")}
                </th>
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
                      <Link
                        href={`${base}/topics#${clusterAnchor(c.id)}`}
                        className="hover:text-accent-hover underline-offset-2 hover:underline"
                      >
                        {c.name}
                      </Link>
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
                        <span className="text-muted text-small">{to("map.state.planning")}</span>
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

async function MoneyPhrases({ phrases, base, to, format }) {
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
            <th className={`${ui.th} ${ui.num}`}>
              <WithInfo
                text={to("money.volume")}
                label={tk("info.label", { column: to("money.volume") })}
              >
                {tk("info.volume")}
              </WithInfo>
            </th>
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

  // The current step's action is the page's one filled button (F19);
  // done steps keep a quiet text link.
  const go = (href, label) => (
    <div>
      <ButtonLink href={href} variant="primary">
        {label}
      </ButtonLink>
    </div>
  );

  function body(key) {
    if (key === "connect") {
      return live ? null : go(`${base}/connections/wordpress`, to("setup.connect.action"));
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
          <div className="grid justify-items-start gap-3">
            <p className="text-warn text-sm font-medium">{t("brief.state.draft")}</p>
            <ButtonLink href={`${base}/brief`} variant="primary">
              {t("brief.open")}
            </ButtonLink>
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
              {body(s.key) ? <div className="pt-1.5">{body(s.key)}</div> : null}
            </div>
          </li>
        ))}
      </ol>
    </Panel>
  );
}
