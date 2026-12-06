// Calendar actions (D17, D20, D24, D50): move, skip (later topics move up),
// swap (reserve takes the date), reject, restore, edit, own titles, schedule
// settings, and the lock once writing has started.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { asc, eq, sql } from "drizzle-orm";
import { calendarItems, planRuns, sites } from "@/db/schema/index.js";
import {
  CalendarError,
  addCustomerTitle,
  approveTopic,
  editItem,
  moveItem,
  removeItem,
  reorderItem,
  restoreItem,
  saveScheduleSettings,
  scheduleReserveItem,
} from "@/lib/planning/calendar.js";
import { placeNewItems } from "@/lib/planning/calendar.js";
import { upcomingSlots, scheduleOf } from "@/lib/planning/schedule.js";
import { queryKey } from "@/lib/gates.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { plannedSite } from "../helpers/planning.js";

beforeEach(resetDb);
afterAll(closeDb);

const db = () => getDb();

/** Planner items placed directly (no AI): `n` topics, first ones get slots. */
async function seedItems(site, names, { topicApproval = "not_required", planRunId = null } = {}) {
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
        job: { suggested_title: `${name} – tytuł`, primary_keyword: name },
        plannerJob: { suggested_title: `${name} – tytuł` },
        topicApproval,
        planRunId,
      })),
    );
  });
}

async function all(siteId) {
  return db()
    .select()
    .from(calendarItems)
    .where(eq(calendarItems.siteId, siteId))
    .orderBy(sql`${calendarItems.scheduledPublishAt} ASC NULLS LAST`, asc(calendarItems.id));
}

const byName = (rows, name) => rows.find((r) => r.primaryKeyword === name);

async function expectCode(promise, code) {
  await expect(promise).rejects.toSatisfy((e) => e instanceof CalendarError && e.code === code);
}

describe("calendar actions", () => {
  it("one seed's topics are spread: at most 2 dated, never back to back (D61)", async () => {
    const { site, user } = await plannedSite();
    const run = async (seed) =>
      (
        await db()
          .insert(planRuns)
          .values({ siteId: site.id, mode: "plan", seed, status: "ok" })
          .returning()
      )[0].id;
    const a = await run("jak się modlić");
    await seedItems(site, ["modlitwa", "modlitwa wieczorem", "wstawiennicza", "duch"], {
      planRunId: a,
    });
    let rows = await all(site.id);
    const dated = rows.filter((r) => r.status === "scheduled");
    expect(dated.map((r) => r.primaryKeyword)).toEqual(["modlitwa", "modlitwa wieczorem"]);
    const slots = upcomingSlots(scheduleOf(site), { count: 3 });
    expect(dated.map((r) => r.scheduledPublishAt)).toEqual([
      slots[0].publishAt,
      slots[2].publishAt,
    ]);

    // A second seed fills the gaps; seed A's dated topics keep their dates.
    const b = await run("czym jest łaska");
    await seedItems(site, ["łaska", "łaska co to znaczy"], { planRunId: b });
    rows = await all(site.id);
    expect(rows.filter((r) => r.status === "scheduled").map((r) => r.primaryKeyword)).toEqual([
      "modlitwa",
      "łaska",
      "modlitwa wieczorem",
      "łaska co to znaczy",
    ]);

    // Swapping a seed-A topic lets the next one from reserve in.
    await removeItem({
      siteId: site.id,
      itemId: byName(rows, "modlitwa wieczorem").id,
      kind: "swap",
      userId: user.id,
    });
    rows = await all(site.id);
    const order = rows.filter((r) => r.status === "scheduled").map((r) => r.primaryKeyword);
    expect(order).toEqual(["modlitwa", "łaska", "wstawiennicza", "łaska co to znaczy"]);
  });

  it("moves an item: the two neighbours swap dates", async () => {
    const { site, user } = await plannedSite();
    await seedItems(site, ["alfa", "beta", "gamma"]);
    const before = await all(site.id);
    await moveItem({
      siteId: site.id,
      itemId: byName(before, "beta").id,
      direction: "up",
      userId: user.id,
    });
    const after = await all(site.id);
    expect(after.map((r) => r.primaryKeyword)).toEqual(["beta", "alfa", "gamma"]);
    expect(byName(after, "beta").scheduledPublishAt).toEqual(
      byName(before, "alfa").scheduledPublishAt,
    );
    expect(byName(after, "beta").customerEditedAt).not.toBeNull();
    await expectCode(
      moveItem({
        siteId: site.id,
        itemId: byName(after, "beta").id,
        direction: "up",
        userId: user.id,
      }),
      "no_neighbour",
    );
  });

  it("skip: later planner topics move up, the last slot is refilled from reserve", async () => {
    const { site, user } = await plannedSite({ site: { publishDays: [1, 2, 3, 4, 5] } });
    const slots = upcomingSlots(scheduleOf({ ...site, publishDays: [1, 2, 3, 4, 5] }), {
      until: new Date(Date.now() + 35 * 86_400_000),
    }).length;
    const names = Array.from({ length: slots + 1 }, (_, i) => `temat ${i}`);
    await seedItems(site, names);
    const before = await all(site.id);
    expect(before.filter((r) => r.status === "reserve")).toHaveLength(1);
    const first = before[0];
    const second = before[1];
    await removeItem({ siteId: site.id, itemId: first.id, kind: "skip", userId: user.id });
    const after = await all(site.id);
    expect(byName(after, first.primaryKeyword)).toMatchObject({
      status: "skipped",
      skipReason: "skipped",
    });
    expect(byName(after, second.primaryKeyword).scheduledPublishAt).toEqual(
      first.scheduledPublishAt,
    );
    expect(after.filter((r) => r.status === "reserve")).toHaveLength(0);
    expect(after.filter((r) => r.status === "scheduled")).toHaveLength(slots);
  });

  it("swap: the date stays and a reserve topic takes it", async () => {
    const { site, user } = await plannedSite({ site: { publishDays: [1, 2, 3, 4, 5] } });
    const slots = upcomingSlots(scheduleOf({ ...site, publishDays: [1, 2, 3, 4, 5] }), {
      until: new Date(Date.now() + 35 * 86_400_000),
    }).length;
    await seedItems(
      site,
      Array.from({ length: slots + 1 }, (_, i) => `temat ${i}`),
    );
    const before = await all(site.id);
    const target = before[2];
    const reserve = before.find((r) => r.status === "reserve");
    const res = await removeItem({
      siteId: site.id,
      itemId: target.id,
      kind: "swap",
      userId: user.id,
    });
    expect(res.refill).toBe(true);
    const after = await all(site.id);
    expect(byName(after, reserve.primaryKeyword).scheduledPublishAt).toEqual(
      target.scheduledPublishAt,
    );
    expect(byName(after, before[3].primaryKeyword).scheduledPublishAt).toEqual(
      before[3].scheduledPublishAt,
    );
  });

  it("restore puts a skipped topic back on its date when it's still free", async () => {
    const { site, user } = await plannedSite();
    await seedItems(site, ["alfa", "beta"]);
    const [a] = await all(site.id);
    await removeItem({ siteId: site.id, itemId: a.id, kind: "swap", userId: user.id });
    await restoreItem({ siteId: site.id, itemId: a.id, userId: user.id });
    const [back] = await db().select().from(calendarItems).where(eq(calendarItems.id, a.id));
    expect(back).toMatchObject({ status: "scheduled", skipReason: null });
    expect(back.scheduledPublishAt).toEqual(a.scheduledPublishAt);
  });

  it("topic approval: approve, or reject (= swap) (D20)", async () => {
    const { site, user } = await plannedSite();
    await seedItems(site, ["alfa", "beta"], { topicApproval: "pending" });
    const [a, b] = await all(site.id);
    await approveTopic({ siteId: site.id, itemId: a.id, userId: user.id });
    await removeItem({ siteId: site.id, itemId: b.id, kind: "reject", userId: user.id });
    const rows = await all(site.id);
    expect(byName(rows, "alfa").topicApproval).toBe("approved");
    expect(byName(rows, "beta")).toMatchObject({
      status: "skipped",
      topicApproval: "rejected",
      skipReason: "rejected",
    });
    await expectCode(
      approveTopic({ siteId: site.id, itemId: a.id, userId: user.id }),
      "bad_request",
    );
  });

  it("edit keeps the customer's title word for word in the writer's job", async () => {
    const { site, user } = await plannedSite();
    await seedItems(site, ["alfa"]);
    const [a] = await all(site.id);
    await editItem({
      siteId: site.id,
      itemId: a.id,
      title: "  Mój  nowy tytuł ",
      notes: "Krótko.",
      sourceMode: "only_mine",
      userId: user.id,
    });
    const [e] = await all(site.id);
    expect(e).toMatchObject({
      customerTitle: "Mój nowy tytuł",
      notes: "Krótko.",
      sourceMode: "only_mine",
    });
    expect(e.job.suggested_title).toBe("Mój nowy tytuł");
    expect(e.customerEditedAt).not.toBeNull();
  });

  it("drag and drop: the item takes the target's date, the ones between shift", async () => {
    const { site, user } = await plannedSite();
    await seedItems(site, ["alfa", "beta", "gamma", "delta"]);
    const before = await all(site.id);
    const dates = before.map((r) => r.scheduledPublishAt.getTime());
    const writes = before.map((r) => r.writeStartAt.getTime());
    // Down: alfa onto gamma's date; beta and gamma move up one slot.
    await reorderItem({
      siteId: site.id,
      itemId: byName(before, "alfa").id,
      targetId: byName(before, "gamma").id,
      userId: user.id,
    });
    let after = await all(site.id);
    expect(after.map((r) => r.primaryKeyword)).toEqual(["beta", "gamma", "alfa", "delta"]);
    expect(after.map((r) => r.scheduledPublishAt.getTime())).toEqual(dates);
    expect(after.map((r) => r.writeStartAt.getTime())).toEqual(writes);
    expect(after.slice(0, 3).every((r) => r.customerEditedAt)).toBe(true);
    expect(byName(after, "delta").customerEditedAt).toBeNull();
    // Up: delta onto beta's date (the first slot).
    await reorderItem({
      siteId: site.id,
      itemId: byName(after, "delta").id,
      targetId: byName(after, "beta").id,
      userId: user.id,
    });
    after = await all(site.id);
    expect(after.map((r) => r.primaryKeyword)).toEqual(["delta", "beta", "gamma", "alfa"]);
    expect(after.map((r) => r.scheduledPublishAt.getTime())).toEqual(dates);
    // Same place: nothing happens.
    expect(
      await reorderItem({ siteId: site.id, itemId: after[0].id, targetId: after[0].id }),
    ).toEqual({ moved: 0 });
  });

  it("drag and drop never moves a topic whose writing has started", async () => {
    const { site, user } = await plannedSite();
    await seedItems(site, ["alfa", "beta", "gamma"]);
    const rows = await all(site.id);
    await db()
      .update(calendarItems)
      .set({ writeStartAt: new Date(Date.now() - 60_000) })
      .where(eq(calendarItems.id, byName(rows, "beta").id));
    await expectCode(
      reorderItem({
        siteId: site.id,
        itemId: byName(rows, "alfa").id,
        targetId: byName(rows, "gamma").id,
        userId: user.id,
      }),
      "locked",
    );
    expect((await all(site.id)).map((r) => r.primaryKeyword)).toEqual(["alfa", "beta", "gamma"]);
    await expectCode(
      reorderItem({ siteId: site.id, itemId: rows[0].id, targetId: crypto.randomUUID() }),
      "not_scheduled",
    );
  });

  it("locks items whose writing has started (D24)", async () => {
    const { site, user } = await plannedSite();
    await seedItems(site, ["alfa", "beta"]);
    const [a] = await all(site.id);
    await db()
      .update(calendarItems)
      .set({ writeStartAt: new Date(Date.now() - 60_000) })
      .where(eq(calendarItems.id, a.id));
    await expectCode(
      removeItem({ siteId: site.id, itemId: a.id, kind: "skip", userId: user.id }),
      "locked",
    );
    await expectCode(
      editItem({ siteId: site.id, itemId: a.id, title: "Nowy", userId: user.id }),
      "locked",
    );
    const b = (await all(site.id))[1];
    await expectCode(
      moveItem({ siteId: site.id, itemId: b.id, direction: "up", userId: user.id }),
      "locked",
    );
  });

  it("own title on a taken date pushes the planner topic to reserve; another own title can't", async () => {
    const { site, user } = await plannedSite();
    await seedItems(site, ["alfa"]);
    const [a] = await all(site.id);
    const ymd = a.scheduledPublishAt.toLocaleDateString("en-CA", { timeZone: "Europe/Warsaw" });
    const item = await addCustomerTitle({
      siteId: site.id,
      userId: user.id,
      title: "Mój temat",
      date: ymd,
    });
    expect(item.scheduledPublishAt).toEqual(a.scheduledPublishAt);
    expect(byName(await all(site.id), "alfa").status).toBe("reserve");
    await expectCode(
      addCustomerTitle({ siteId: site.id, userId: user.id, title: "Drugi", date: ymd }),
      "date_taken",
    );
    await expectCode(
      addCustomerTitle({
        siteId: site.id,
        userId: user.id,
        title: "Za wcześnie",
        date: new Date().toISOString().slice(0, 10),
      }),
      "date_too_soon",
    );
    await expectCode(
      addCustomerTitle({ siteId: site.id, userId: user.id, title: " " }),
      "title_required",
    );
  });

  it("schedule settings move editable items onto the new days in order", async () => {
    const { site, user } = await plannedSite();
    await seedItems(site, ["alfa", "beta", "gamma"]);
    await saveScheduleSettings({
      siteId: site.id,
      publishDays: [1],
      publishTime: "07:30",
      topicApproval: true,
      userId: user.id,
    });
    const rows = (await all(site.id)).filter((r) => r.status === "scheduled");
    expect(rows.map((r) => r.primaryKeyword)).toEqual(["alfa", "beta", "gamma"]);
    for (const r of rows) {
      const local = r.scheduledPublishAt.toLocaleString("en-GB", {
        timeZone: "Europe/Warsaw",
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
      expect(local).toBe("Mon 07:30");
      expect(r.topicApproval).toBe("pending"); // topic approval switched on (D20)
    }
    await expectCode(
      saveScheduleSettings({
        siteId: site.id,
        publishDays: [],
        publishTime: "07:30",
        userId: user.id,
      }),
      "no_days",
    );
  });

  it("schedules a reserve topic on the next free date", async () => {
    const { site, user } = await plannedSite({ site: { publishDays: [3] } });
    const names = Array.from({ length: 8 }, (_, i) => `temat ${i}`);
    await seedItems(site, names);
    const reserve = (await all(site.id)).filter((r) => r.status === "reserve");
    expect(reserve.length).toBeGreaterThan(0);
    await scheduleReserveItem({ siteId: site.id, itemId: reserve[0].id, userId: user.id });
    const [r] = await db().select().from(calendarItems).where(eq(calendarItems.id, reserve[0].id));
    expect(r.status).toBe("scheduled");
  });
});
