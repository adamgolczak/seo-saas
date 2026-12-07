// Ustawienia: approval mode and window, topic approval (D20, D33, R8).
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, asc, eq } from "drizzle-orm";
import { articles, briefCustomerFields, calendarItems, sites } from "@/db/schema/index.js";
import { CalendarError, placeNewItems, saveApprovalSettings } from "@/lib/planning/calendar.js";
import { MANUAL_WINDOW_DAYS, WRITE_LEAD_DAYS } from "@/lib/planning/schedule.js";
import { queryKey } from "@/lib/gates.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { plannedSite } from "../helpers/planning.js";
import { reviewArticle } from "../helpers/review.js";

beforeEach(resetDb);
afterAll(closeDb);

const db = () => getDb();
const DAY = 24 * 60 * 60 * 1000;

async function seed(site, names) {
  return db().transaction(async (tx) => {
    const [locked] = await tx.select().from(sites).where(eq(sites.id, site.id)).for("update");
    return placeNewItems(
      tx,
      locked,
      names.map((name) => ({
        siteId: site.id,
        customerId: site.customerId,
        origin: "planner",
        primaryKeyword: name,
        primaryQueryKey: queryKey(name),
        job: { suggested_title: name, primary_keyword: name },
        plannerJob: { suggested_title: name },
        topicApproval: "not_required",
      })),
    );
  });
}

const scheduled = (siteId) =>
  db()
    .select()
    .from(calendarItems)
    .where(and(eq(calendarItems.siteId, siteId), eq(calendarItems.status, "scheduled")))
    .orderBy(asc(calendarItems.scheduledPublishAt));

describe("approval settings", () => {
  it("a new window moves write starts, topic approval toggles, values stick as customer fields", async () => {
    const { site, user } = await plannedSite({ site: { autoAfterDays: 3 } });
    await seed(site, ["alfa", "beta"]);
    const before = await scheduled(site.id);
    expect(before.length).toBeGreaterThan(0);

    await saveApprovalSettings({
      siteId: site.id,
      approvalMode: "auto_after_days",
      autoAfterDays: 7,
      topicApproval: true,
      userId: user.id,
    });
    const [s] = await db().select().from(sites).where(eq(sites.id, site.id));
    expect(s).toMatchObject({
      approvalMode: "auto_after_days",
      autoAfterDays: 7,
      topicApprovalRequired: true,
    });
    for (const r of await scheduled(site.id)) {
      // A 7-day window needs window + 1 day, more than the week (D136).
      expect(r.scheduledPublishAt.getTime() - r.writeStartAt.getTime()).toBe(8 * DAY);
      expect(r.topicApproval).toBe("pending");
    }
    const own = await db()
      .select()
      .from(briefCustomerFields)
      .where(eq(briefCustomerFields.siteId, site.id));
    expect(Object.fromEntries(own.map((f) => [f.jsonPath, f.value]))).toMatchObject({
      "publishing.approval": "auto_after_days",
      "publishing.auto_after_days": 7,
    });

    // Manual uses the fixed window (D33); topic approval off frees waiting topics.
    await saveApprovalSettings({
      siteId: site.id,
      approvalMode: "always_manual",
      topicApproval: false,
      userId: user.id,
    });
    for (const r of await scheduled(site.id)) {
      expect(r.scheduledPublishAt.getTime() - r.writeStartAt.getTime()).toBe(
        Math.max(WRITE_LEAD_DAYS, MANUAL_WINDOW_DAYS + 1) * DAY,
      );
      expect(r.topicApproval).toBe("not_required");
    }
    const [s2] = await db().select().from(sites).where(eq(sites.id, site.id));
    expect(s2).toMatchObject({ approvalMode: "always_manual", autoAfterDays: 7 });

    await expect(
      saveApprovalSettings({
        siteId: site.id,
        approvalMode: "auto_after_days",
        autoAfterDays: 9,
        userId: user.id,
      }),
    ).rejects.toSatisfy((e) => e instanceof CalendarError && e.code === "bad_request");
  });

  it("switching to manual stops auto-publishing of articles in review; back to auto doesn't lower it", async () => {
    const { site, user, article } = await reviewArticle({ publishIn: 5 });
    expect(article.approvalDueAt).not.toBeNull();
    const res = await saveApprovalSettings({
      siteId: site.id,
      approvalMode: "always_manual",
      userId: user.id,
    });
    expect(res.held).toBe(1);
    let [a] = await db().select().from(articles).where(eq(articles.id, article.id));
    expect(a).toMatchObject({ requiresManualApproval: true, approvalDueAt: null });

    await saveApprovalSettings({
      siteId: site.id,
      approvalMode: "auto_after_days",
      autoAfterDays: 2,
      userId: user.id,
    });
    [a] = await db().select().from(articles).where(eq(articles.id, article.id));
    expect(a).toMatchObject({ requiresManualApproval: true, approvalDueAt: null });
  });
});
