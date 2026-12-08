import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import {
  KdBadge,
  kdBand,
  Notice,
  PageHeader,
  PageSkeleton,
  Panel,
  StateTag,
  ProgressSteps,
  TextLink,
  WorkProgress,
  ui,
} from "@/components/ui.js";
import { LiveRefresh } from "@/components/app/live-refresh.js";
import {
  AddTitleForm,
  EditItem,
  ItemButtons,
  PlanNowButton,
  WriteNowButton,
} from "@/components/app/calendar-forms.js";
import { SortableSchedule } from "@/components/app/sortable-schedule.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { getAccess } from "@/lib/customers.js";
import { listCalendar } from "@/lib/planning/calendar.js";
import { ACTIVE_STATUSES, attemptsFor, latestRuns, planningStopped } from "@/lib/planning/runs.js";
import { minCustomerDate } from "@/lib/planning/schedule.js";
import { openMaterials } from "@/lib/planning/material.js";
import { manualProgress, planProgress, progressProps } from "@/lib/progress.js";
import { queuedTopUpSince } from "@/jobs/live.js";
import { canWriteNow } from "@/lib/articles/handoff.js";
import { planLimits } from "@/lib/limits.js";
import { getConfig } from "@/lib/config.js";

export default async function CalendarPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-page grid w-full content-start gap-5">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Calendar params={params} />
      </Suspense>
    </div>
  );
}

async function Calendar({ params }) {
  const { id } = await params;
  const { user, customerId, scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const t = await getTranslations("Calendar");
  const tk = await getTranslations("Keywords");
  const tp = await getTranslations("Progress");
  const format = await getFormatter();
  const isAdmin = user.role === "admin";
  const [cal, runs, access, materials, limits] = await Promise.all([
    listCalendar(site.id),
    latestRuns(site.id, 10),
    getAccess(customerId),
    openMaterials(site.id),
    planLimits(customerId),
  ]);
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
  const hasBrief = Boolean(site.activeBriefVersionId);
  // "Napisz teraz" (D109): Pro writes at once; Starter sees it locked.
  const writeNowOn = hasBrief && Boolean(access?.hasAccess) && getConfig().articlePipeline;
  const busy = planWorking || preparing.size > 0 || (noFit && !noFitCapped);

  const warningText = (w) =>
    t.has(`warnings.${w.code}`)
      ? t(`warnings.${w.code}`, { title: w.title ?? "", text: w.text ?? "" })
      : null;

  function Item({ it, actions }) {
    const customer = it.origin === "customer";
    // From 1280px the actions sit right of the topic, not under it, so the
    // full-width list stays short; the edit form opens in that column.
    return (
      <div className="grid gap-x-8 gap-y-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,34rem)]">
        <div className="grid min-w-0 content-start gap-2">
          {it.scheduledPublishAt ? (
            <p className="text-muted text-xs">{date(it.scheduledPublishAt)}</p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/app/sites/${site.id}/calendar/${it.id}`}
              className="hover:text-accent-hover text-[0.9375rem] font-semibold underline-offset-4 hover:underline"
            >
              {it.title}
            </Link>
            {it.topicApproval === "pending" ? (
              <StateTag status="check">{t("item.badge.pending")}</StateTag>
            ) : null}
            {it.status === "scheduled" && !it.editable ? (
              <StateTag status="progress">{t("item.badge.locked")}</StateTag>
            ) : null}
            {customer || it.customerEditedAt ? (
              <span className="text-muted text-xs">
                {t(
                  it.fromMaterial
                    ? "item.badge.material"
                    : customer
                      ? "item.badge.customer"
                      : "item.badge.edited",
                )}
              </span>
            ) : null}
          </div>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{t("item.keyword", { keyword: it.primaryKeyword })}</span>
            <span className="text-muted" aria-hidden="true">
              ·
            </span>
            <span className="text-muted">
              {it.searchVolume == null
                ? t("item.noData")
                : t("item.volume", {
                    volume: format.number(it.searchVolume, { useGrouping: "always" }),
                  })}
            </span>
            {kdBand(it.keywordDifficulty) ? (
              <>
                <span className="text-muted" aria-hidden="true">
                  ·
                </span>
                <span className="text-muted">{t("item.kd")}</span>
                <KdBadge
                  value={it.keywordDifficulty}
                  label={tk(`kdBand.${kdBand(it.keywordDifficulty)}`)}
                />
              </>
            ) : null}
          </p>
          {preparing.has(it.id) ? (
            <ProgressSteps
              className="max-w-sm"
              {...progressProps(
                tp,
                manualProgress(preparing.get(it.id)),
                preparing.get(it.id).updatedAt,
              )}
            />
          ) : null}
          {it.cluster ? (
            <p className="text-muted text-sm">{t("item.cluster", { cluster: it.cluster })}</p>
          ) : null}
          {it.notes ? <p className="text-sm">{t("item.notes", { notes: it.notes })}</p> : null}
          {it.status === "scheduled" ? (
            <p className="text-muted text-xs">
              {t("item.writeStart", { date: shortDate(it.writeStartAt) })}
            </p>
          ) : null}
          {(it.warnings ?? []).map((w, i) => {
            const text = warningText(w);
            return text ? (
              <p key={i} className="text-warn text-sm">
                {text}
              </p>
            ) : null;
          })}
        </div>
        <div className="flex flex-wrap items-start gap-2 xl:content-start xl:justify-end">
          {actions.length ? (
            <ItemButtons
              siteId={site.id}
              itemId={it.id}
              actions={actions}
              className="xl:justify-end"
            />
          ) : null}
          {it.editable && it.status === "scheduled" ? (
            <EditItem siteId={site.id} item={it} customer={customer} />
          ) : null}
          {writeNowOn && canWriteNow(it) && !preparing.has(it.id) ? (
            <WriteNowButton siteId={site.id} itemId={it.id} locked={!limits.instantWriting} />
          ) : null}
        </div>
      </div>
    );
  }
  const row = "border-line border-t py-3.5 first:border-t-0 first:pt-0 last:pb-0";

  const scheduledActions = (it, i, list) => {
    if (!it.editable) return [];
    const a = [];
    if (i > 0 && list[i - 1].editable) a.push("up");
    if (i < list.length - 1 && list[i + 1].editable) a.push("down");
    if (it.topicApproval === "pending") a.push("approve", "reject");
    else a.push("swap");
    a.push("skip");
    if (
      it.origin === "customer" &&
      !preparing.has(it.id) &&
      (!it.job || it.warnings?.some((w) => w.code === "plan_failed"))
    ) {
      a.push("replan");
    }
    return a;
  };

  return (
    <>
      <LiveRefresh active={busy} />
      <PageHeader
        title={t("title")}
        sub={t("lead")}
        actions={<TextLink href={`/app/sites/${site.id}/settings`}>{t("settingsLink")}</TextLink>}
      />

      {!hasBrief ? (
        <Notice tone="warn">
          {t("needsBrief")}{" "}
          <TextLink href={`/app/sites/${site.id}/brief`}>{t("openBrief")}</TextLink>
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
        <Notice tone="warn">{t("run.failed")}</Notice>
      ) : null}
      {noFit ? <Notice>{noFitCapped ? t("run.noFitLater") : t("run.noFit")}</Notice> : null}

      {hasBrief ? (
        <Panel
          title={t("scheduled.title")}
          actions={
            <>
              <TextLink href={`/app/sites/${site.id}/keywords`}>{t("keywordsLink")}</TextLink>
              {!planWorking && access?.hasAccess ? <PlanNowButton siteId={site.id} /> : null}
            </>
          }
        >
          {cal.scheduled.length ? (
            <SortableSchedule
              siteId={site.id}
              items={cal.scheduled.map((it) => ({
                id: it.id,
                title: it.title,
                date: date(it.scheduledPublishAt),
                editable: it.editable,
              }))}
              rows={cal.scheduled.map((it, i, list) => (
                <Item key={it.id} it={it} actions={scheduledActions(it, i, list)} />
              ))}
            />
          ) : (
            <p className="text-muted text-sm">{t("empty")}</p>
          )}
        </Panel>
      ) : null}

      {cal.reserve.length ? (
        <Panel title={t("reserve.title")}>
          <p className="text-muted text-sm">{t("reserve.lead")}</p>
          <ul className="grid gap-3">
            {cal.reserve.map((it) => (
              <li key={it.id} className={row}>
                <Item
                  it={it}
                  actions={
                    it.topicApproval === "pending"
                      ? ["schedule", "approve", "reject"]
                      : ["schedule", "skip"]
                  }
                />
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      {hasBrief ? (
        <Panel title={t("add.title")}>
          <p className="text-muted text-sm">{t("add.lead")}</p>
          <AddTitleForm siteId={site.id} minDate={minCustomerDate(site)} />
        </Panel>
      ) : null}

      {hasBrief ? (
        <Panel
          title={t("fromMaterial.title")}
          actions={
            access?.hasAccess ? (
              <Link href={`/app/sites/${site.id}/calendar/material`} className={ui.primary}>
                {t("fromMaterial.open")}
              </Link>
            ) : null
          }
        >
          <p className="text-muted text-sm">
            {t(site.industryCode === "church" ? "fromMaterial.leadChurch" : "fromMaterial.lead")}
          </p>
          {materials.length ? (
            <div className="grid gap-2">
              <p className="text-sm font-medium">{t("fromMaterial.waiting")}</p>
              <ul className="grid gap-2">
                {materials.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <StateTag
                      status={
                        m.status === "failed" ? "bad" : m.status === "ready" ? "check" : "progress"
                      }
                    >
                      {t(`fromMaterial.state.${m.status}`)}
                    </StateTag>
                    <Link
                      href={`/app/sites/${site.id}/calendar/material/${m.id}`}
                      className="hover:text-accent-hover min-w-0 flex-1 truncate underline-offset-4 hover:underline"
                    >
                      {m.text}
                    </Link>
                    <span className="text-muted text-xs">{shortDate(m.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Panel>
      ) : null}

      {cal.skipped.length ? (
        <Panel title={t("skipped.title")}>
          <ul className="grid gap-3">
            {cal.skipped.map((it) => (
              <li key={it.id} className="grid gap-1">
                <p>
                  {it.title}{" "}
                  <span className="text-muted text-sm">
                    ({t(`skipped.reason.${it.skipReason ?? "skipped"}`)})
                  </span>
                </p>
                <ItemButtons siteId={site.id} itemId={it.id} actions={["restore"]} />
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      {isAdmin ? (
        <Panel title={t("admin.title")}>
          {runs.length ? (
            <ul className="grid gap-2 text-sm">
              {runs.map((r) => (
                <li key={r.id}>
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
            <p className="text-muted text-sm">{t("admin.none")}</p>
          )}
        </Panel>
      ) : null}
    </>
  );
}
