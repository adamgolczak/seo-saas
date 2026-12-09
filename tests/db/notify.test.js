// The `notify` sweep (M7 minimum, D111 to D115): customer e-mails from
// "Dziennik pracy" entries, review reminders, "damy znać" notices, admin
// alerts, and the incident fixes that came with them.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import {
  articles,
  authUsers,
  briefRuns,
  calendarItems,
  emailLog,
  incidents,
  siteEvents,
  sites,
  slowNotices,
} from "@/db/schema/index.js";
import { logEvent } from "@/lib/events.js";
import { notifyEvents } from "@/lib/notify/events.js";
import { sendPublishStuck, sendReviewReminders } from "@/lib/notify/reminders.js";
import { sendMonthlySummaries } from "@/lib/notify/monthly.js";
import { localDate, zonedTime } from "@/lib/planning/schedule.js";
import { queryKey } from "@/lib/gates.js";
import { closeSlowNotices, openSlowNotices } from "@/lib/notify/slow.js";
import { alertFailedJobs, alertIncidents } from "@/lib/notify/admin.js";
import { reportSweepError, resolveIncident, resolvePublishFailed } from "@/lib/incidents.js";
import { setComplimentary } from "@/lib/customers.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { customerWithAccess } from "../helpers/plugin.js";
import { plannedSite } from "../helpers/planning.js";
import { reviewArticle } from "../helpers/review.js";

beforeEach(resetDb);
afterAll(closeDb);

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

let jobs = [];
const send = async (name, data, options, tx) => {
  expect(tx).toBeTruthy(); // always in the transaction that wrote the email_log row
  jobs.push({ name, data });
};
beforeEach(() => {
  jobs = [];
});

/** Mark everything written so far as looked at, so a test sees only its own events. */
const settle = () => getDb().execute(sql`UPDATE site_events SET notified_at = now()`);

const event = (siteId, code, params = {}, extra = {}) =>
  logEvent(getDb(), { siteId, code, params, ...extra });

describe("e-mails from Dziennik pracy (D111)", () => {
  it("queues one e-mail per member for events that need one, in the same transaction", async () => {
    const { site, user, customerId } = await plannedSite();
    await settle();
    await event(site.id, "article_ready", { title: "Przegląd pieca", manual: true });
    await event(site.id, "plan_done", { count: 2, seed: "piec" });

    expect(await notifyEvents({ send })).toBe(1);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].name).toBe("email-send");
    expect(jobs[0].data).toMatchObject({
      kind: "article_ready",
      userId: user.id,
      params: { title: "Przegląd pieca", site: site.name },
    });
    expect(jobs[0].data.params.url).toBe(`http://localhost:3100/app/sites/${site.id}/articles`);
    const [log] = await getDb().select().from(emailLog).where(eq(emailLog.kind, "article_ready"));
    expect(log).toMatchObject({ customerId, userId: user.id, status: "pending" });
    expect(jobs[0].data.emailLogId).toBe(log.id);

    const left = await getDb().execute(
      sql`SELECT count(*)::int AS n FROM site_events WHERE notified_at IS NULL`,
    );
    expect(left.rows[0].n).toBe(0);
    // A second sweep finds nothing new.
    expect(await notifyEvents({ send })).toBe(0);
  });

  it("sends nothing to a customer without access or for an archived site", async () => {
    const { site, customerId, user } = await plannedSite();
    await settle();
    await setComplimentary({ customerId, until: null, note: null, adminUserId: user.id });
    await event(site.id, "site_offline");
    expect(await notifyEvents({ send })).toBe(0);

    const b = await plannedSite();
    await settle();
    await getDb().update(sites).set({ archivedAt: new Date() }).where(eq(sites.id, b.site.id));
    await event(b.site.id, "site_offline");
    expect(await notifyEvents({ send })).toBe(0);
    expect(jobs).toHaveLength(0);
  });

  it("skips events older than 3 days (after a long outage)", async () => {
    const { site } = await plannedSite();
    await settle();
    await event(
      site.id,
      "article_published",
      { title: "x" },
      { at: new Date(Date.now() - 4 * DAY) },
    );
    expect(await notifyEvents({ send })).toBe(0);
  });

  it("never e-mails events from before this migration (backfilled as looked at)", async () => {
    const { site } = await plannedSite();
    const [e] = await getDb()
      .insert(siteEvents)
      .values({ siteId: site.id, code: "site_offline", notifiedAt: new Date() })
      .returning();
    expect(e.notifiedAt).toBeTruthy();
    expect(await notifyEvents({ send })).toBe(0);
  });
});

describe("review reminders on manual sites (D113)", () => {
  async function waiting({ manual = true, since, publishIn = 3 } = {}) {
    const ctx = await reviewArticle({ manual, publishIn });
    await getDb()
      .insert(siteEvents)
      .values({
        siteId: ctx.site.id,
        code: "article_ready",
        articleId: ctx.article.id,
        params: { title: ctx.version.title, manual },
        at: since,
        notifiedAt: since,
      });
    return ctx;
  }

  it("reminds once after 2 days in review, only on sites that need approval", async () => {
    const now = new Date();
    const manual = await waiting({ since: new Date(now.getTime() - 2 * DAY - MIN) });
    await waiting({ manual: false, since: new Date(now.getTime() - 2 * DAY - MIN) });

    expect(await sendReviewReminders({ now, send })).toBe(1);
    expect(jobs[0].data).toMatchObject({
      kind: "review_reminder",
      params: { title: manual.version.title },
    });
    expect(jobs[0].data.params.url).toContain(`/articles/${manual.article.id}`);
    expect(await sendReviewReminders({ now: new Date(now.getTime() + HOUR), send })).toBe(0);
  });

  it("doesn't remind while a revision is running", async () => {
    const now = new Date();
    const ctx = await waiting({ since: new Date(now.getTime() - 3 * DAY) });
    await getDb().execute(sql`
      INSERT INTO revision_requests (article_id, site_id, request_text, base_version_id, status, period_month)
      VALUES (${ctx.article.id}, ${ctx.site.id}, 'krócej', ${ctx.version.id}, 'queued',
              date_trunc('month', now())::date)
    `);
    expect(await sendReviewReminders({ now, send })).toBe(0);
  });
});

describe("publish stuck e-mail (D114)", () => {
  it("tells the customer once after 3 failed publishes", async () => {
    const ctx = await reviewArticle();
    await getDb()
      .update(articles)
      .set({ status: "approved", approvedVersionId: ctx.version.id, publishAttempts: 2 })
      .where(eq(articles.id, ctx.article.id));
    expect(await sendPublishStuck({ send })).toBe(0);
    await getDb()
      .update(articles)
      .set({ publishAttempts: 3 })
      .where(eq(articles.id, ctx.article.id));
    expect(await sendPublishStuck({ send })).toBe(1);
    expect(jobs[0].data.kind).toBe("publish_stuck");
    await getDb()
      .update(articles)
      .set({ publishAttempts: 4 })
      .where(eq(articles.id, ctx.article.id));
    expect(await sendPublishStuck({ send })).toBe(0);
  });
});

describe("topics from material ready (F3)", () => {
  it("e-mails when on time, and leaves a slow run to the slow notice's e-mail", async () => {
    const { site } = await plannedSite();
    await settle();
    const quick = "0193a000-0000-7000-8000-000000000001";
    const slow = "0193a000-0000-7000-8000-000000000002";
    await getDb()
      .insert(slowNotices)
      .values({ siteId: site.id, kind: "material", refId: slow, noticedAt: new Date() });
    await event(site.id, "material_ready", { materialId: quick, topics: 3 });
    await event(site.id, "material_ready", { materialId: slow, topics: 3 });

    expect(await notifyEvents({ send })).toBe(1);
    expect(jobs[0].data).toMatchObject({ kind: "material_ready" });
    expect(jobs[0].data.params.url).toBe(
      `http://localhost:3100/app/sites/${site.id}/calendar/material/${quick}`,
    );
  });
});

describe("damy znać: slow runs (D112)", () => {
  it("e-mails when a slow profile field run ends, not when it was quick", async () => {
    const { site } = await plannedSite();
    const now = new Date();
    const [slow] = await getDb()
      .insert(briefRuns)
      .values({ siteId: site.id, request: "field:audience", status: "running" })
      .returning();
    await getDb().execute(
      sql`UPDATE brief_runs SET updated_at = ${new Date(now.getTime() - 6 * MIN)} WHERE id = ${slow.id}`,
    );
    expect(await openSlowNotices({ now })).toBe(1);
    expect(await openSlowNotices({ now })).toBe(0); // one open notice per run
    expect(await closeSlowNotices({ now, send })).toBe(0); // still running

    await getDb().update(briefRuns).set({ status: "done" }).where(eq(briefRuns.id, slow.id));
    expect(await closeSlowNotices({ now, send })).toBe(1);
    expect(jobs[0].data).toMatchObject({ kind: "slow_brief_ok" });
    expect(jobs[0].data.params.url).toContain(`/app/sites/${site.id}/brief`);
    const [n] = await getDb().select().from(slowNotices);
    expect(n).toMatchObject({ kind: "brief", outcome: "ok" });
    expect(await closeSlowNotices({ now, send })).toBe(0);
  });

  it("closes a slow full profile run silently (the profile-ready e-mail covers it)", async () => {
    const { site } = await plannedSite();
    const now = new Date();
    const [run] = await getDb()
      .insert(briefRuns)
      .values({ siteId: site.id, request: "full", status: "crawling" })
      .returning();
    await getDb().execute(
      sql`UPDATE brief_runs SET updated_at = ${new Date(now.getTime() - 10 * MIN)} WHERE id = ${run.id}`,
    );
    await openSlowNotices({ now });
    await getDb().update(briefRuns).set({ status: "done" }).where(eq(briefRuns.id, run.id));
    expect(await closeSlowNotices({ now, send })).toBe(0);
    const [n] = await getDb().select().from(slowNotices);
    expect(n.outcome).toBe("silent");
    expect(n.closedAt).toBeTruthy();
  });

  it("ignores slow daily planning runs nobody waits for", async () => {
    const { site } = await plannedSite();
    const now = new Date();
    await getDb().execute(sql`
      INSERT INTO plan_runs (site_id, mode, status, reason, updated_at)
      VALUES (${site.id}, 'seeds', 'queued', 'daily', ${new Date(now.getTime() - HOUR)})
    `);
    expect(await openSlowNotices({ now })).toBe(0);
  });

  it("waits for the whole planning chain, then says whether topics were added", async () => {
    const { site } = await plannedSite();
    const now = new Date();
    const old = new Date(now.getTime() - 10 * MIN);
    const { rows } = await getDb().execute(sql`
      INSERT INTO plan_runs (site_id, mode, status, reason, updated_at)
      VALUES (${site.id}, 'seeds', 'queued', 'settings', ${old}) RETURNING id
    `);
    expect(await openSlowNotices({ now })).toBe(1);
    // Seeds chosen: no topics yet, and within the grace the next run may start.
    await getDb().execute(sql`
      UPDATE plan_runs SET status = 'ok', finished_at = ${now} WHERE id = ${rows[0].id}
    `);
    expect(await closeSlowNotices({ now, send })).toBe(0);
    // The plan run follows: still the same notice while it runs.
    const t1 = new Date(now.getTime() + MIN);
    const { rows: plan } = await getDb().execute(sql`
      INSERT INTO plan_runs (site_id, mode, status, reason, updated_at)
      VALUES (${site.id}, 'plan', 'planning', 'settings', ${t1}) RETURNING id
    `);
    expect(await closeSlowNotices({ now: new Date(now.getTime() + 5 * MIN), send })).toBe(0);
    await getDb().execute(sql`
      UPDATE plan_runs SET status = 'ok', finished_at = ${t1} WHERE id = ${plan[0].id}
    `);
    expect(await closeSlowNotices({ now: new Date(now.getTime() + 6 * MIN), send })).toBe(1);
    expect(jobs[0].data.kind).toBe("slow_plan_ok");
  });

  it("says no topics were added when the chain ends without a plan", async () => {
    const { site } = await plannedSite();
    const now = new Date();
    const { rows } = await getDb().execute(sql`
      INSERT INTO plan_runs (site_id, mode, status, reason, updated_at)
      VALUES (${site.id}, 'plan', 'fetching_data', 'manual', ${new Date(now.getTime() - 10 * MIN)})
      RETURNING id
    `);
    await openSlowNotices({ now });
    await getDb().execute(sql`
      UPDATE plan_runs SET status = 'no_fit', finished_at = ${now} WHERE id = ${rows[0].id}
    `);
    expect(await closeSlowNotices({ now: new Date(now.getTime() + 3 * MIN), send })).toBe(1);
    expect(jobs[0].data.kind).toBe("slow_plan_none");
    expect(jobs[0].data.params.url).toContain(`/app/sites/${site.id}/activity`);
  });
});

describe("admin alerts (D115)", () => {
  async function admin() {
    const [u] = await getDb()
      .insert(authUsers)
      .values({
        id: `adm-${Date.now()}`,
        name: "Adam",
        email: `adm-${Date.now()}@example.com`,
        role: "admin",
      })
      .returning();
    return u;
  }

  it("alerts at once for a new incident, again only after 24 h", async () => {
    const a = await admin();
    const { site, customerId } = await plannedSite();
    await getDb()
      .insert(incidents)
      .values({
        customerId,
        siteId: site.id,
        kind: "site_offline",
        details: { last_checkin_at: new Date().toISOString() },
      });
    const now = new Date();
    expect(await alertIncidents({ now, send })).toBe(1);
    expect(jobs[0].data).toMatchObject({
      kind: "admin_incidents",
      userId: a.id,
      params: { count: 1 },
    });
    expect(jobs[0].data.params.items[0]).toMatchObject({
      fresh: "yes",
      kind: "Strona nie łączy się",
      where: site.name,
    });
    const [log] = await getDb().select().from(emailLog).where(eq(emailLog.kind, "admin_incidents"));
    expect(log.customerId).toBeNull(); // admin e-mails are a shared cost

    expect(await alertIncidents({ now: new Date(now.getTime() + HOUR), send })).toBe(0);
    expect(await alertIncidents({ now: new Date(now.getTime() + 25 * HOUR), send })).toBe(1);
    expect(jobs[1].data.params.items[0].fresh).toBe("no");
  });

  it("alerts for sweep errors only once they repeated", async () => {
    await admin();
    const ctx = await reviewArticle();
    const err = new Error("boom");
    await reportSweepError("publish", { articleId: ctx.article.id, err });
    await reportSweepError("publish", { articleId: ctx.article.id, err });
    expect(await alertIncidents({ send })).toBe(0);
    await reportSweepError("publish", { articleId: ctx.article.id, err: new Error("boom 3") });
    const open = await getDb().select().from(incidents).where(eq(incidents.kind, "sweep_error"));
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ siteId: ctx.site.id, customerId: ctx.site.customerId });
    expect(open[0].details).toMatchObject({
      step: "publish",
      count: 3,
      error: "boom 3",
      first_error: "boom",
    });
    expect(await alertIncidents({ send })).toBe(1);
  });

  it("sums up failed jobs at most once an hour", async () => {
    await admin();
    const failed = [
      { id: "j1", name: "article-write", output: { message: "overloaded" } },
      { id: "j2", name: "article-write", output: { message: "overloaded" } },
      { id: "j3", name: "plan-run", output: { message: "40202" } },
    ];
    const failedJobs = async () => failed;
    const now = new Date();
    expect(await alertFailedJobs({ now, send, failedJobs })).toBe(1);
    expect(jobs[0].data.params).toMatchObject({
      count: 3,
      items: [
        { queue: "article-write", count: 2, error: "overloaded" },
        { queue: "plan-run", count: 1, error: "40202" },
      ],
    });
    expect(
      await alertFailedJobs({ now: new Date(now.getTime() + 30 * MIN), send, failedJobs }),
    ).toBe(0);
    expect(
      await alertFailedJobs({
        now: new Date(now.getTime() + 61 * MIN),
        send,
        failedJobs: async () => [],
      }),
    ).toBe(0);
  });

  it("doesn't report failed admin alert e-mails (they would feed themselves)", async () => {
    await admin();
    const failedJobs = async () => [
      { id: "e1", name: "email-send", data: { kind: "admin_failed_jobs" }, output: {} },
      { id: "e2", name: "email-send", data: { kind: "admin_incidents" }, output: {} },
    ];
    expect(await alertFailedJobs({ send, failedJobs })).toBe(0);
    const withCustomerMail = async () => [
      ...(await failedJobs()),
      { id: "e3", name: "email-send", data: { kind: "article_ready" }, output: { message: "x" } },
    ];
    expect(await alertFailedJobs({ send, failedJobs: withCustomerMail })).toBe(1);
    expect(jobs[0].data.params).toMatchObject({ count: 1, items: [{ queue: "email-send" }] });
  });

  it("sends no alerts when there is no admin", async () => {
    const { site, customerId } = await plannedSite();
    await getDb().insert(incidents).values({ customerId, siteId: site.id, kind: "site_offline" });
    expect(await alertIncidents({ send })).toBe(0);
    const [i] = await getDb().select().from(incidents);
    expect(i.lastAlertedAt).toBeNull(); // alerted later, once an admin exists
  });
});

describe("incidents", () => {
  it("closes publish_failed once nothing on the site waits for a publish retry", async () => {
    const ctx = await reviewArticle();
    const db = getDb();
    await db.insert(incidents).values({
      customerId: ctx.site.customerId,
      siteId: ctx.site.id,
      kind: "publish_failed",
    });
    await db
      .update(articles)
      .set({ status: "approved", approvedVersionId: ctx.version.id, publishAttempts: 1 })
      .where(eq(articles.id, ctx.article.id));
    await db.transaction((tx) => resolvePublishFailed(tx, ctx.site.id));
    expect((await db.select().from(incidents))[0].status).toBe("open");

    await db.update(articles).set({ publishAttempts: 0 }).where(eq(articles.id, ctx.article.id));
    await db.transaction((tx) => resolvePublishFailed(tx, ctx.site.id));
    const [i] = await db.select().from(incidents);
    expect(i.status).toBe("resolved");
    expect(i.resolvedAt).toBeTruthy();
  });

  it("admin 'Zamknij' resolves an open incident once and logs it", async () => {
    const { site, customerId, user } = await plannedSite();
    const [i] = await getDb()
      .insert(incidents)
      .values({ customerId, siteId: site.id, kind: "site_offline" })
      .returning();
    expect(await resolveIncident({ id: i.id, adminUserId: user.id })).toBe(true);
    expect(await resolveIncident({ id: i.id, adminUserId: user.id })).toBe(false);
    const { rows } = await getDb().execute(
      sql`SELECT action FROM audit_log WHERE action = 'incident.resolved'`,
    );
    expect(rows).toHaveLength(1);
  });

  it("a second customer with access gets their own e-mails", async () => {
    const other = await customerWithAccess();
    const { site } = await plannedSite();
    await settle();
    await event(site.id, "site_online");
    expect(await notifyEvents({ send })).toBe(1);
    expect(jobs[0].data.userId).not.toBe(other.user.id);
    const rows = await getDb()
      .select()
      .from(emailLog)
      .where(and(eq(emailLog.kind, "site_online"), eq(emailLog.userId, other.user.id)));
    expect(rows).toHaveLength(0);
  });
});

describe("monthly summary (D146)", () => {
  const tz = "Europe/Warsaw";
  /** 10:00 Warsaw on the 1st of next month: the summary of this month is due. */
  function nextFirst() {
    const [y, m] = localDate(new Date(), tz).split("-").map(Number);
    const ny = m === 12 ? y + 1 : y;
    const nm = m === 12 ? 1 : m + 1;
    const first = `${ny}-${String(nm).padStart(2, "0")}-01`;
    return { at: (hhmm) => zonedTime(first, hhmm, tz) };
  }

  it("sends one summary per site and month with what was published, waits and is planned", async () => {
    const ctx = await reviewArticle();
    const second = await reviewArticle();
    // ctx: published this month; second: still waiting (no approval window: [TK]).
    await getDb()
      .update(articles)
      .set({ status: "published", publishedVersionId: ctx.version.id })
      .where(eq(articles.id, ctx.article.id));
    await getDb()
      .update(articles)
      .set({ approvalDueAt: null })
      .where(eq(articles.id, second.article.id));
    await event(
      ctx.site.id,
      "article_published",
      { title: ctx.version.title, url: "https://firma.pl/przeglad-pieca/" },
      { articleId: ctx.article.id },
    );
    const next = nextFirst();
    await getDb()
      .insert(calendarItems)
      .values({
        siteId: ctx.site.id,
        customerId: ctx.site.customerId,
        origin: "customer",
        primaryKeyword: "serwis pieca",
        primaryQueryKey: queryKey("serwis pieca"),
        customerTitle: "Serwis pieca krok po kroku",
        status: "scheduled",
        scheduledPublishAt: new Date(next.at("12:00").getTime() + 5 * DAY),
        writeStartAt: new Date(next.at("12:00").getTime() + 3 * DAY),
      });

    // Too early on the 1st, and nothing on the last day of the month.
    expect(await sendMonthlySummaries({ now: next.at("08:59"), send })).toBe(0);
    expect(await sendMonthlySummaries({ now: next.at("10:00"), send })).toBe(2);
    const mine = jobs.find((j) => j.data.userId === ctx.user.id);
    expect(mine.data.kind).toBe("monthly_summary");
    const { sections, published, url } = mine.data.params;
    expect(published).toBe(1);
    expect(url).toBe(`http://localhost:3100/app/sites/${ctx.site.id}`);
    expect(sections.map((s) => s.key)).toEqual(["published", "plan"]);
    expect(sections[0].items[0]).toMatchObject({
      title: ctx.version.title,
      href: "https://firma.pl/przeglad-pieca/",
    });
    expect(sections[1].items[0].title).toBe("Serwis pieca krok po kroku");

    const other = jobs.find((j) => j.data.userId === second.user.id);
    expect(other.data.params.sections).toEqual([
      { key: "todo", items: [{ key: "review", count: 1 }], more: 0 },
    ]);
    // Once per month, also on the 2nd.
    expect(
      await sendMonthlySummaries({ now: new Date(next.at("10:00").getTime() + DAY), send }),
    ).toBe(0);
  });

  it("skips sites with nothing to show and sites added this month", async () => {
    const quiet = await plannedSite();
    const next = nextFirst();
    expect(await sendMonthlySummaries({ now: next.at("10:00"), send })).toBe(0);
    // Offline is worth telling, but not for a site added in the month being summed up.
    await getDb()
      .update(sites)
      .set({ connectionStatus: "disconnected" })
      .where(eq(sites.id, quiet.site.id));
    expect(await sendMonthlySummaries({ now: new Date(), send })).toBe(0);
    expect(await sendMonthlySummaries({ now: next.at("10:00"), send })).toBe(1);
    expect(jobs[0].data.params.sections[0].items).toEqual([{ key: "offline" }]);
  });
});
