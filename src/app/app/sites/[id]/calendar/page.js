import { Fragment, Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import {
  ButtonLink,
  Dash,
  EmptyState,
  KdBadge,
  kdBand,
  Notice,
  PageHeader,
  PageSkeleton,
  Panel,
  StateTag,
  ProgressSteps,
  TabNav,
  TextLink,
  WorkProgress,
  ui,
} from "@/components/ui.js";
import { LiveRefresh } from "@/components/app/live-refresh.js";
import { HeadTag, InfoTip, WithInfo } from "@/components/app/info-tip.js";
import { isHeadPhrase } from "@/lib/keyword-metrics.js";
import {
  AddTopicPanel,
  ApproveAllButton,
  PlanNowButton,
  RowActions,
} from "@/components/app/calendar-forms.js";
import { SortableSchedule } from "@/components/app/sortable-schedule.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { getAccess } from "@/lib/customers.js";
import { listCalendar } from "@/lib/planning/calendar.js";
import { phraseOverlaps, siteTopics } from "@/lib/overview.js";
import { ACTIVE_STATUSES, attemptsFor, latestRuns, planningStopped } from "@/lib/planning/runs.js";
import { minCustomerDate } from "@/lib/planning/schedule.js";
import { openMaterials } from "@/lib/planning/material.js";
import { manualProgress, planProgress, progressProps } from "@/lib/progress.js";
import { queuedTopUpSince } from "@/jobs/live.js";
import { canWriteNow } from "@/lib/articles/handoff.js";
import { planLimits } from "@/lib/limits.js";
import { getConfig } from "@/lib/config.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("calendar");

const TABS = ["scheduled", "reserve", "skipped", "log"];

export default async function CalendarPage({ params, searchParams }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-page grid w-full content-start gap-6">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Calendar params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

/** Publishing days and hour in a few words, e.g. "czwartek, 09:00" or "wt., czw. · 09:00". */
function scheduleLabel(site, format) {
  const days = [...(site.publishDays ?? [])].sort((a, b) => a - b);
  // 2024-01-01 was a Monday, so day d (1 = Monday) is 2024-01-0d.
  const name = (d, weekday) =>
    format.dateTime(new Date(Date.UTC(2024, 0, d, 12)), { weekday, timeZone: "UTC" });
  const time = String(site.publishTime ?? "").slice(0, 5);
  if (!days.length) return time;
  if (days.length === 1) return `${name(days[0], "long")}, ${time}`;
  return `${days.map((d) => name(d, "short")).join(", ")} · ${time}`;
}

async function Calendar({ params, searchParams }) {
  const { id } = await params;
  const sp = (await searchParams) ?? {};
  const { user, customerId, scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const t = await getTranslations("Calendar");
  const tk = await getTranslations("Keywords");
  const tp = await getTranslations("Progress");
  const format = await getFormatter();
  const isAdmin = user.role === "admin";
  const [cal, runs, access, materials, limits, topics] = await Promise.all([
    listCalendar(site.id),
    latestRuns(site.id, 10),
    getAccess(customerId),
    openMaterials(site.id),
    planLimits(customerId),
    siteTopics(site.id),
  ]);
  // Phrases shared with another live topic (J.7, D151), per topic row.
  const overlaps = phraseOverlaps(topics).byItem;
  const isActive = (r) => ACTIVE_STATUSES.includes(r.status);
  const planActive = runs.find((r) => r.mode !== "manual" && isActive(r));
  const lastPlan = runs.find((r) => r.mode !== "manual");
  // A queued top-up is work too: it starts the next plan run (ux-plan §4).
  const topUpSince =
    site.activeBriefVersionId && !planActive ? await queuedTopUpSince(site.id) : null;
  const planWorking = Boolean(planActive || topUpSince);
  const attempts = isAdmin ? await attemptsFor(runs.map((r) => r.id)) : [];
  // Last run found nothing fitting (D57): the next seed is tried at once,
  // unless a cap stops it; then the customer hears "tomorrow" (no numbers).
  const noFit = !planWorking && lastPlan?.status === "no_fit";
  const noFitCapped = noFit ? Boolean(await planningStopped(site.id)) : false;
  // Customer titles being checked (manual runs), by calendar item.
  const preparing = new Map(
    runs.filter((r) => r.mode === "manual" && isActive(r)).map((r) => [r.calendarItemId, r]),
  );
  const rowDate = (d) =>
    format.dateTime(d, {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone: site.timezone,
    });
  const date = (d) =>
    format.dateTime(d, {
      weekday: "long",
      day: "numeric",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: site.timezone,
    });
  const shortDate = (d) =>
    format.dateTime(d, { day: "numeric", month: "short", timeZone: site.timezone });
  const num = (v) => format.number(v, { useGrouping: "always" });
  const hasBrief = Boolean(site.activeBriefVersionId);
  // "Napisz teraz" (D109): Pro writes at once; Starter sees it locked.
  const writeNowOn = hasBrief && Boolean(access?.hasAccess) && getConfig().articlePipeline;
  const busy = planWorking || preparing.size > 0 || (noFit && !noFitCapped);
  const tabs = TABS.filter((k) => k !== "log" || isAdmin);
  const tab = tabs.includes(sp.tab) ? sp.tab : "scheduled";
  const base = `/app/sites/${site.id}/calendar`;
  const pendingIn = (list) => list.filter((it) => it.topicApproval === "pending");
  const pendingTopics = pendingIn(cal.scheduled).length + pendingIn(cal.reserve).length;
  // A topic whose article failed is back in reserve (or gone); its skipped
  // original is the app's own business (J.1, F2). Admins still see it.
  const skipped = isAdmin
    ? cal.skipped
    : cal.skipped.filter((it) => it.skipReason !== "write_failed");
  // An empty date (D130), once, among the topics: the next topic after it.
  const vacantRows = cal.vacant.map((at) => ({
    key: `vacant-${at.getTime()}`,
    beforeId: cal.scheduled.find((it) => new Date(it.scheduledPublishAt) > at)?.id ?? null,
    cells: <VacantCells at={at} />,
  }));
  const readyMaterials = materials.filter((m) => m.status === "ready").length;

  // Planner notes and gate findings are internal (English, jargon): admins only (H.2).
  const ADMIN_WARNINGS = new Set(["gate", "planner_note"]);
  const warningText = (w) =>
    (!ADMIN_WARNINGS.has(w.code) || isAdmin) && t.has(`warnings.${w.code}`)
      ? t(`warnings.${w.code}`, { title: w.title ?? "", text: w.text ?? "" })
      : null;

  /** Topic cell: title, phrase · group, quiet tags, progress, notes, warnings. */
  function TopicCell({ it }) {
    const customer = it.origin === "customer";
    return (
      <td className={`${ui.td} min-w-[18rem]`} data-cell="main">
        <div className="grid gap-1">
          <Link
            href={`/app/sites/${site.id}/calendar/${it.id}`}
            className="hover:text-accent-hover font-medium underline-offset-4 hover:underline"
          >
            {it.title}
          </Link>
          <p className="text-muted text-small">
            {[it.primaryKeyword, it.cluster ? t("item.groupShort", { cluster: it.cluster }) : null]
              .filter(Boolean)
              .join(" · ")}
            {customer || it.customerEditedAt ? (
              <>
                {" · "}
                {t(
                  it.fromMaterial
                    ? "item.badge.material"
                    : customer
                      ? "item.badge.customer"
                      : "item.badge.edited",
                )}
              </>
            ) : null}
          </p>
          {preparing.has(it.id) ? (
            <ProgressSteps
              className="mt-1 max-w-sm"
              {...progressProps(
                tp,
                manualProgress(preparing.get(it.id)),
                preparing.get(it.id).updatedAt,
              )}
            />
          ) : null}
          {it.notes ? (
            <p className="text-muted text-small line-clamp-2">
              {t("item.notes", { notes: it.notes })}
            </p>
          ) : null}
          {(overlaps.get(it.id) ?? []).map((o) => (
            <p key={o.keyword} className="text-muted text-small">
              {o.others.length === 1
                ? t("item.shared", { keyword: o.keyword, title: o.others[0].title })
                : t("item.sharedMore", {
                    keyword: o.keyword,
                    title: o.others[0].title,
                    count: o.others.length,
                  })}
            </p>
          ))}
          {(it.warnings ?? []).map((w, i) => {
            const text = warningText(w);
            return text ? (
              <p key={i} className="text-warn text-small">
                {text}
              </p>
            ) : null;
          })}
        </div>
      </td>
    );
  }

  function MetricCells({ it }) {
    return (
      <>
        <td className={`${ui.td} ${ui.num} max-sm:order-1`} data-label={t("col.volume")}>
          {it.searchVolume == null ? <Dash label={t("item.noData")} /> : num(it.searchVolume)}
          {isHeadPhrase(it.searchVolume) ? (
            <span className="mt-1 flex justify-end">
              <HeadTag text={tk("headTag")} label={tk("headTagLabel")}>
                {tk("info.head")}
              </HeadTag>
            </span>
          ) : null}
        </td>
        <td className={`${ui.td} max-sm:order-1`} data-label={t("col.kd")}>
          <KdBadge
            value={it.keywordDifficulty}
            label={
              kdBand(it.keywordDifficulty) ? tk(`kdBand.${kdBand(it.keywordDifficulty)}`) : null
            }
          />
        </td>
      </>
    );
  }

  function StateCell({ it }) {
    let tag;
    if (it.topicApproval === "pending")
      tag = <StateTag status="check">{t("state.pending")}</StateTag>;
    else if (preparing.has(it.id))
      tag = <StateTag status="progress">{t("state.preparing")}</StateTag>;
    else if (it.status === "scheduled" && !it.editable)
      tag = <StateTag status="progress">{t("state.locked")}</StateTag>;
    else if (it.status === "reserve")
      tag = <StateTag status="empty">{t("state.reserve")}</StateTag>;
    else tag = <StateTag status="progress">{t("state.planned")}</StateTag>;
    return <td className={ui.td}>{tag}</td>;
  }

  /** An empty date: no topic, no actions; approving a topic fills it (D130). */
  function VacantCells({ at }) {
    return (
      <>
        <td className={`${ui.td} whitespace-nowrap max-sm:basis-full`}>
          <p className="font-medium first-letter:uppercase">{rowDate(at)}</p>
        </td>
        <td className={`${ui.td} min-w-[18rem]`} data-cell="main">
          <div className="grid gap-1">
            <p className="font-medium">{t("vacant.title")}</p>
            <p className="text-muted text-small">
              {t(pendingTopics ? "vacant.leadPending" : "vacant.lead")}
            </p>
          </div>
        </td>
        <td className={ui.td} data-cell="hide-sm" />
        <td className={ui.td} data-cell="hide-sm" />
        <td className={ui.td}>
          <StateTag status={pendingTopics ? "check" : "empty"}>
            {t(pendingTopics ? "vacant.statePending" : "vacant.state")}
          </StateTag>
        </td>
        <td className={ui.td} data-cell="hide-sm" />
      </>
    );
  }

  const scheduledMenu = (it, i, list) => {
    if (!it.editable) return [];
    const a = [];
    if (i > 0 && list[i - 1].editable) a.push("up");
    if (i < list.length - 1 && list[i + 1].editable) a.push("down");
    if (it.topicApproval !== "pending") a.push("swap");
    a.push("skip");
    if (
      it.origin === "customer" &&
      !preparing.has(it.id) &&
      (!it.job || it.warnings?.some((w) => w.code === "plan_failed"))
    ) {
      a.push("replan");
    }
    if (it.topicApproval === "pending") a.push("reject");
    return a;
  };

  // SEO columns carry an (i) (F12): what the number means and where it's from.
  const INFO = { date: ["publish", "what"], volume: ["volume", "label"], kd: ["kd", "label"] };
  const th = (key, extra = "") => (
    <th key={key} className={`${ui.th} ${extra}`}>
      {INFO[key] ? (
        <WithInfo
          text={t(`col.${key}`)}
          label={tk(`info.${INFO[key][1]}`, { column: t(`col.${key}`) })}
        >
          {tk(`info.${INFO[key][0]}`)}
        </WithInfo>
      ) : (
        t(`col.${key}`)
      )}
    </th>
  );
  const actionsTh = (
    <th key="actions" className={`${ui.th} text-right`}>
      <span className="sr-only">{t("col.actions")}</span>
    </th>
  );

  // `other`: the tab with the rest of the pending topics, so the counts add
  // up to the badge and Przegląd ("6 here, 1 in reserve" = 7, J.9).
  function ApprovalBar({ list, other }) {
    const pending = pendingIn(list);
    if (!pending.length) return null;
    const rest = other ? pendingIn(other.list).length : 0;
    const first = pending
      .filter((it) => it.writeStartAt)
      .map((it) => new Date(it.writeStartAt))
      .sort((a, b) => a - b)[0];
    return (
      <Notice
        tone="warn"
        title={t("approveAll.title", { count: pending.length })}
        action={<ApproveAllButton siteId={site.id} itemIds={pending.map((it) => it.id)} />}
      >
        {first ? t("approveAll.firstWrite", { date: shortDate(first) }) : t("approveAll.lead")}
        {rest ? (
          <>
            {" "}
            <Link
              href={other.href}
              className="text-accent-hover font-medium underline underline-offset-4"
            >
              {t(other.key, { count: rest })}
            </Link>
          </>
        ) : null}
      </Notice>
    );
  }

  return (
    <>
      <LiveRefresh active={busy} />
      <PageHeader
        title={t("title")}
        sub={t("lead")}
        actions={
          <>
            {/* A setting, not an action: text plus "Zmień" (F26). */}
            <p className="text-muted mr-2 text-sm">
              {t("scheduleShort", { when: scheduleLabel(site, format) })}{" "}
              <TextLink
                href={`/app/sites/${site.id}/settings`}
                aria-label={t("settingsLink")}
                className="ml-1"
              >
                {t("scheduleChange")}
              </TextLink>
            </p>
            {hasBrief && access?.hasAccess ? (
              <span className="inline-flex items-center gap-1">
                <ButtonLink href={`${base}/material`}>
                  {t("fromMaterial.button")}
                  {readyMaterials ? (
                    <span className="bg-warn-soft text-warn rounded-full px-1.5 text-xs font-semibold tabular-nums">
                      {readyMaterials}
                    </span>
                  ) : null}
                </ButtonLink>
                <InfoTip label={t("fromMaterial.hintLabel")}>{t("fromMaterial.hint")}</InfoTip>
              </span>
            ) : null}
            {hasBrief ? <AddTopicPanel siteId={site.id} minDate={minCustomerDate(site)} /> : null}
          </>
        }
      />

      {!hasBrief ? (
        <Notice
          tone="warn"
          action={<TextLink href={`/app/sites/${site.id}/brief`}>{t("openBrief")}</TextLink>}
        >
          {t("needsBrief")}
        </Notice>
      ) : null}
      {hasBrief && !access?.hasAccess ? <Notice tone="warn">{t("noAccess")}</Notice> : null}
      {planWorking ? (
        <WorkProgress
          title={
            planActive?.mode === "plan" && planActive.seed
              ? t("run.plan", { seed: planActive.seed })
              : t("run.working")
          }
          away={tp("away")}
          {...progressProps(tp, planProgress(planActive), planActive?.updatedAt ?? topUpSince)}
        />
      ) : null}
      {!planWorking &&
      lastPlan &&
      ["failed", "failed_check", "wrong_market"].includes(lastPlan.status) ? (
        <Notice>{t("run.failed")}</Notice>
      ) : null}
      {noFit ? <Notice>{noFitCapped ? t("run.noFitLater") : t("run.noFit")}</Notice> : null}

      {hasBrief || cal.reserve.length || skipped.length ? (
        <div className="grid min-w-0 gap-6">
          <TabNav
            label={t("tabs.label")}
            current={tab}
            items={tabs.map((k) => ({
              key: k,
              href: k === "scheduled" ? base : `${base}?tab=${k}`,
              label: t(`tabs.${k}`),
              count:
                k === "scheduled"
                  ? cal.scheduled.length
                  : k === "reserve"
                    ? cal.reserve.length
                    : k === "skipped"
                      ? skipped.length
                      : null,
              attention: k === "reserve" && pendingIn(cal.reserve).length > 0,
            }))}
          />

          {tab === "scheduled" ? (
            <>
              <ApprovalBar
                list={cal.scheduled}
                other={{
                  list: cal.reserve,
                  href: `${base}?tab=reserve`,
                  key: "approveAll.inReserve",
                }}
              />
              {cal.scheduled.length || vacantRows.length ? (
                <SortableSchedule
                  siteId={site.id}
                  fixed={vacantRows}
                  items={cal.scheduled.map((it) => ({
                    id: it.id,
                    title: it.title,
                    date: date(it.scheduledPublishAt),
                    editable: it.editable,
                  }))}
                  head={[
                    th("date"),
                    th("topic"),
                    th("volume", ui.num),
                    th("kd"),
                    th("state"),
                    actionsTh,
                  ]}
                  rows={cal.scheduled.map((it, i, list) => (
                    <Fragment key={it.id}>
                      {/* Phone (F29): every row reads the same way: topic,
                          date line, then state · searches · difficulty, then
                          actions. */}
                      <td className={`${ui.td} whitespace-nowrap max-sm:basis-full`}>
                        <div className="max-sm:flex max-sm:items-baseline max-sm:gap-2">
                          <p className="font-medium first-letter:uppercase">
                            {rowDate(it.scheduledPublishAt)}
                          </p>
                          {it.status === "scheduled" && it.writeStartAt ? (
                            <p className="text-muted text-xs">
                              {t("item.writeStartShort", { date: shortDate(it.writeStartAt) })}
                            </p>
                          ) : null}
                        </div>
                      </td>
                      <TopicCell it={it} />
                      <MetricCells it={it} />
                      <StateCell it={it} />
                      <td className={`${ui.td} text-right max-sm:order-2`} data-cell="actions">
                        <RowActions
                          siteId={site.id}
                          item={{
                            id: it.id,
                            title: it.title,
                            notes: it.notes,
                            customerKeyword: it.customerKeyword,
                          }}
                          primary={it.editable && it.topicApproval === "pending" ? "approve" : null}
                          menu={scheduledMenu(it, i, list)}
                          edit={
                            it.editable && it.status === "scheduled"
                              ? { customer: it.origin === "customer" }
                              : null
                          }
                          writeNow={
                            writeNowOn && canWriteNow(it) && !preparing.has(it.id)
                              ? { locked: !limits.instantWriting }
                              : null
                          }
                        />
                      </td>
                    </Fragment>
                  ))}
                />
              ) : hasBrief ? (
                <EmptyState>{t("empty")}</EmptyState>
              ) : null}
              {hasBrief ? (
                <div className="text-muted text-small flex flex-wrap items-center gap-x-4 gap-y-2">
                  {cal.scheduled.some((it) => it.editable) ? (
                    <>
                      {/* Phones have no drag handles (F29). */}
                      <span className="flex-[1_1_20rem] max-sm:hidden">{t("drag.leadShort")}</span>
                      <span className="flex-[1_1_20rem] sm:hidden">{t("drag.leadPhone")}</span>
                    </>
                  ) : null}
                  <TextLink href={`/app/sites/${site.id}/keywords`}>{t("keywordsLink")}</TextLink>
                  {!planWorking && access?.hasAccess ? <PlanNowButton siteId={site.id} /> : null}
                </div>
              ) : null}
              {materials.length ? (
                <Panel title={t("fromMaterial.waiting")} padded={false}>
                  <table className={ui.table}>
                    <tbody>
                      {materials.map((m) => (
                        <tr key={m.id}>
                          <td className={`${ui.td} w-44`}>
                            <StateTag
                              status={
                                m.status === "failed"
                                  ? "bad"
                                  : m.status === "ready"
                                    ? "check"
                                    : "progress"
                              }
                            >
                              {t(`fromMaterial.state.${m.status}`)}
                            </StateTag>
                          </td>
                          <td className={`${ui.td} max-w-0 truncate`}>
                            <Link
                              href={`${base}/material/${m.id}`}
                              className="hover:text-accent-hover underline-offset-4 hover:underline"
                            >
                              {m.text}
                            </Link>
                          </td>
                          <td className={`${ui.td} text-muted w-24 text-right text-xs`}>
                            {shortDate(m.createdAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Panel>
              ) : null}
            </>
          ) : null}

          {tab === "reserve" ? (
            <>
              <p className="text-muted text-sm">{t("reserve.lead")}</p>
              <ApprovalBar
                list={cal.reserve}
                other={{ list: cal.scheduled, href: base, key: "approveAll.inSchedule" }}
              />
              {cal.reserve.length ? (
                <div className="relative overflow-x-auto">
                  <table className={`${ui.table} table-stack min-w-[48rem]`}>
                    <thead>
                      <tr>
                        {th("topic")}
                        {th("volume", ui.num)}
                        {th("kd")}
                        {th("state")}
                        {actionsTh}
                      </tr>
                    </thead>
                    <tbody>
                      {cal.reserve.map((it) => {
                        const pending = it.topicApproval === "pending";
                        return (
                          <tr key={it.id}>
                            <TopicCell it={it} />
                            <MetricCells it={it} />
                            <StateCell it={it} />
                            <td className={`${ui.td} text-right`} data-cell="actions">
                              <RowActions
                                siteId={site.id}
                                item={{ id: it.id, title: it.title }}
                                primary={pending ? "approve" : "schedule"}
                                menu={pending ? ["schedule", "reject"] : ["skip"]}
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EmptyState>{t("reserve.empty")}</EmptyState>
              )}
            </>
          ) : null}

          {tab === "skipped" ? (
            skipped.length ? (
              <div className="relative overflow-x-auto">
                <table className={`${ui.table} table-stack min-w-[36rem]`}>
                  <thead>
                    <tr>
                      {th("topic")}
                      {th("reason")}
                      {actionsTh}
                    </tr>
                  </thead>
                  <tbody>
                    {skipped.map((it) => (
                      <tr key={it.id}>
                        <td className={ui.td} data-cell="main">
                          {it.title}
                        </td>
                        <td className={`${ui.td} text-muted`}>
                          {t.has(`skipped.reason.${it.skipReason ?? "skipped"}`)
                            ? t(`skipped.reason.${it.skipReason ?? "skipped"}`)
                            : t("skipped.reason.skipped")}
                        </td>
                        <td className={`${ui.td} text-right`} data-cell="actions">
                          <RowActions
                            siteId={site.id}
                            item={{ id: it.id, title: it.title }}
                            primary="restore"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState>{t("skipped.empty")}</EmptyState>
            )
          ) : null}

          {tab === "log" && isAdmin ? (
            runs.length ? (
              <ul className="divide-line-soft grid divide-y text-sm">
                {runs.map((r) => (
                  <li key={r.id} className="grid gap-0.5 py-3">
                    <p>
                      {t("admin.run", {
                        when: format.dateTime(r.createdAt, {
                          dateStyle: "short",
                          timeStyle: "short",
                        }),
                        mode: r.mode,
                        seed: r.seed ? `„${r.seed}”` : "",
                        status: r.status,
                      })}
                    </p>
                    {r.error ? <p className="text-muted">{r.error}</p> : null}
                    {attempts
                      .filter((a) => a.planRunId === r.id)
                      .map((a) => (
                        <p key={a.attemptNo} className="text-muted">
                          {t("admin.attempt", {
                            no: a.attemptNo,
                            model: a.model,
                            result: a.checkOk ? t("admin.ok") : t("admin.failed"),
                          })}
                          {a.checkFailures?.length
                            ? `: ${a.checkFailures.slice(0, 3).join("; ")}`
                            : ""}
                          {a.summary?.note ? ` · ${a.summary.note}` : ""}
                        </p>
                      ))}
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState>{t("admin.none")}</EmptyState>
            )
          ) : null}
        </div>
      ) : null}
    </>
  );
}
