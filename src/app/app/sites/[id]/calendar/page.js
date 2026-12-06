import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Notice, TextLink } from "@/components/ui.js";
import { AutoRefresh } from "@/components/app/brief-forms.js";
import {
  AddTitleForm,
  EditItem,
  ItemButtons,
  PlanNowButton,
  ScheduleSettingsForm,
} from "@/components/app/calendar-forms.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { getAccess } from "@/lib/customers.js";
import { listCalendar } from "@/lib/planning/calendar.js";
import { ACTIVE_STATUSES, attemptsFor, latestRuns, planningStopped } from "@/lib/planning/runs.js";
import { localDate, scheduleOf, slotOnDate } from "@/lib/planning/schedule.js";

export default async function CalendarPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <main className="mx-auto grid max-w-4xl gap-6 px-4 py-8">
      <Suspense fallback={<p className="text-muted">{t("loading")}</p>}>
        <Calendar params={params} />
      </Suspense>
    </main>
  );
}

const box = "grid gap-3 rounded-md border border-neutral-300 p-4 dark:border-neutral-700";
const badge = "rounded border px-1.5 py-0.5 text-xs";

/** Earliest date a customer can pick for their own title (lead time, D33). */
function minCustomerDate(site) {
  const s = scheduleOf(site);
  for (let i = 0; i < 30; i += 1) {
    const ymd = localDate(new Date(Date.now() + i * 86_400_000), s.timezone);
    if (slotOnDate(s, ymd)) return ymd;
  }
  return undefined;
}

async function Calendar({ params }) {
  const { id } = await params;
  const { user, customerId } = await requireCustomer();
  const site = await getCustomerSite(customerId, id);
  if (!site) notFound();
  const t = await getTranslations("Calendar");
  const format = await getFormatter();
  const isAdmin = user.role === "admin";
  const [cal, runs, access] = await Promise.all([
    listCalendar(site.id),
    latestRuns(site.id, 10),
    getAccess(customerId),
  ]);
  const active = runs.find((r) => ACTIVE_STATUSES.includes(r.status));
  const lastPlan = runs.find((r) => r.mode !== "manual");
  const attempts = isAdmin ? await attemptsFor(runs.map((r) => r.id)) : [];
  // Last run found nothing fitting (D57): the next seed is tried at once,
  // unless a cap stops it; then the customer hears "tomorrow" (no numbers).
  const noFit = !active && lastPlan?.status === "no_fit";
  const noFitCapped = noFit ? Boolean(await planningStopped(site.id)) : false;
  const preparing = new Set(
    runs
      .filter((r) => r.mode === "manual" && ACTIVE_STATUSES.includes(r.status))
      .map((r) => r.calendarItemId),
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
  const stats = (it) =>
    it.searchVolume == null && it.keywordDifficulty == null
      ? t("item.noData")
      : t("item.stats", {
          volume: it.searchVolume ?? t("item.noData"),
          kd: it.keywordDifficulty ?? t("item.noData"),
        });
  const hasBrief = Boolean(site.activeBriefVersionId);
  const busy = Boolean(active) || preparing.size > 0 || (noFit && !noFitCapped);

  const warningText = (w) =>
    t.has(`warnings.${w.code}`)
      ? t(`warnings.${w.code}`, { title: w.title ?? "", text: w.text ?? "" })
      : null;

  function Item({ it, actions }) {
    const customer = it.origin === "customer";
    return (
      <li className="grid gap-2 border-t border-neutral-200 pt-3 first:border-t-0 first:pt-0 dark:border-neutral-800">
        {it.scheduledPublishAt ? (
          <p className="text-muted text-sm">{date(it.scheduledPublishAt)}</p>
        ) : null}
        <p className="font-medium">{it.title}</p>
        <div className="flex flex-wrap gap-2">
          {customer ? (
            <span className={`${badge} border-green-500 text-green-800 dark:text-green-300`}>
              {t("item.badge.customer")}
            </span>
          ) : null}
          {it.topicApproval === "pending" ? (
            <span className={`${badge} border-amber-400 text-amber-800 dark:text-amber-200`}>
              {t("item.badge.pending")}
            </span>
          ) : null}
          {preparing.has(it.id) ? <span className={badge}>{t("item.badge.preparing")}</span> : null}
          {it.status === "scheduled" && !it.editable ? (
            <span className={badge}>{t("item.badge.locked")}</span>
          ) : null}
          {!customer && it.customerEditedAt ? (
            <span className={badge}>{t("item.badge.edited")}</span>
          ) : null}
        </div>
        <p className="text-sm">
          {t("item.keyword", { keyword: it.primaryKeyword })} ·{" "}
          <span className="text-muted">{stats(it)}</span>
        </p>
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
            <p key={i} className="text-sm text-amber-800 dark:text-amber-200">
              {text}
            </p>
          ) : null;
        })}
        {actions.length ? <ItemButtons siteId={site.id} itemId={it.id} actions={actions} /> : null}
        {it.editable && it.status === "scheduled" ? (
          <EditItem siteId={site.id} item={it} customer={customer} />
        ) : null}
      </li>
    );
  }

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
      <AutoRefresh active={busy} everyMs={5000} />
      <p>
        <TextLink href={`/app/sites/${site.id}`}>{t("back")}</TextLink>
      </p>
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <p className="text-sm">{t("lead")}</p>

      {!hasBrief ? (
        <Notice tone="warn">
          {t("needsBrief")}{" "}
          <TextLink href={`/app/sites/${site.id}/brief`}>{t("openBrief")}</TextLink>
        </Notice>
      ) : null}
      {hasBrief && !access?.hasAccess ? <Notice tone="warn">{t("noAccess")}</Notice> : null}
      {active ? (
        <Notice>
          {active.mode === "seeds"
            ? t("run.seeds")
            : active.mode === "manual"
              ? t("run.manual", { title: active.seed ?? "" })
              : t("run.plan", { seed: active.seed ?? "" })}
        </Notice>
      ) : null}
      {!active &&
      lastPlan &&
      ["failed", "failed_check", "wrong_market"].includes(lastPlan.status) ? (
        <Notice tone="warn">{t("run.failed")}</Notice>
      ) : null}
      {noFit ? <Notice>{noFitCapped ? t("run.noFitLater") : t("run.noFit")}</Notice> : null}

      {hasBrief ? (
        <section className={box}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">{t("scheduled.title")}</h2>
            <div className="flex flex-wrap items-center gap-4">
              <TextLink href={`/app/sites/${site.id}/keywords`}>{t("keywordsLink")}</TextLink>
              {!active && access?.hasAccess ? <PlanNowButton siteId={site.id} /> : null}
            </div>
          </div>
          {cal.scheduled.length ? (
            <ol className="grid gap-3">
              {cal.scheduled.map((it, i, list) => (
                <Item key={it.id} it={it} actions={scheduledActions(it, i, list)} />
              ))}
            </ol>
          ) : (
            <p className="text-muted text-sm">{t("empty")}</p>
          )}
        </section>
      ) : null}

      {cal.reserve.length ? (
        <section className={box}>
          <h2 className="text-lg font-semibold">{t("reserve.title")}</h2>
          <p className="text-muted text-sm">{t("reserve.lead")}</p>
          <ul className="grid gap-3">
            {cal.reserve.map((it) => (
              <Item
                key={it.id}
                it={it}
                actions={
                  it.topicApproval === "pending"
                    ? ["schedule", "approve", "reject"]
                    : ["schedule", "skip"]
                }
              />
            ))}
          </ul>
        </section>
      ) : null}

      {hasBrief ? (
        <section className={box}>
          <h2 className="text-lg font-semibold">{t("add.title")}</h2>
          <p className="text-muted text-sm">{t("add.lead")}</p>
          <AddTitleForm siteId={site.id} minDate={minCustomerDate(site)} />
        </section>
      ) : null}

      {cal.skipped.length ? (
        <section className={box}>
          <h2 className="text-lg font-semibold">{t("skipped.title")}</h2>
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
        </section>
      ) : null}

      <section className={box}>
        <h2 className="text-lg font-semibold">{t("settings.title")}</h2>
        <ScheduleSettingsForm
          siteId={site.id}
          days={site.publishDays}
          time={String(site.publishTime).slice(0, 5)}
          topicApproval={site.topicApprovalRequired}
          forced={site.presetForceManualApproval}
        />
      </section>

      {isAdmin ? (
        <section className={box}>
          <h2 className="text-lg font-semibold">{t("admin.title")}</h2>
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
        </section>
      ) : null}
    </>
  );
}
