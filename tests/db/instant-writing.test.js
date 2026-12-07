// Instant writing (D109, D125): "Napisz teraz" on Pro, and every customer's
// first article after onboarding, whatever the plan. Both hand a calendar
// item off at once; the article is marked `instant` so the writer uses the
// regular API, and its publish date stays.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  articles,
  auditLog,
  calendarItems,
  customers,
  siteEvents,
  sites,
} from "@/db/schema/index.js";
import {
  canWriteNow,
  handOffItem,
  WriteNowError,
  writeFirstArticles,
  writeNow,
} from "@/lib/articles/handoff.js";
import { writeMode } from "@/lib/articles/writer.js";
import { QUEUES } from "@/jobs/queues.js";
import { queryKey } from "@/lib/gates.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { plannedSite } from "../helpers/planning.js";

beforeEach(resetDb);
afterAll(closeDb);

const db = () => getDb();
const DAY = 24 * 60 * 60 * 1000;
const now = new Date();
const reload = async (table, id) => (await db().select().from(table).where(eq(table.id, id)))[0];

function fakeSend() {
  const sent = [];
  return { sent, send: async (queue, data, opts) => sent.push({ queue, ...data, opts }) };
}

async function activeSite({ plan = null } = {}) {
  const ctx = await plannedSite();
  await db().update(sites).set({ status: "active" }).where(eq(sites.id, ctx.site.id));
  if (plan) {
    await db()
      .update(customers)
      .set({ planOverrideCode: plan })
      .where(eq(customers.id, ctx.customerId));
  }
  return { ...ctx, site: await reload(sites, ctx.site.id) };
}

/** A scheduled item writing in `writeIn` days, publishing in `publishIn` days. */
async function item(site, name, { writeIn = 10, publishIn = 14, ...values } = {}) {
  const [row] = await db()
    .insert(calendarItems)
    .values({
      siteId: site.id,
      customerId: site.customerId,
      origin: "planner",
      primaryKeyword: name,
      primaryQueryKey: queryKey(name),
      job: { id: "x", primary_keyword: name, suggested_title: `${name}: poradnik` },
      status: "scheduled",
      scheduledPublishAt: new Date(now.getTime() + publishIn * DAY),
      writeStartAt: new Date(now.getTime() + writeIn * DAY),
      ...values,
    })
    .returning();
  return row;
}

describe("Napisz teraz (D109)", () => {
  it("hands a Pro topic off at once, keeps its publish date and logs who asked", async () => {
    const { site, user } = await activeSite(); // complimentary = Pro
    const it1 = await item(site, "przegląd pieca");
    const { sent, send } = fakeSend();

    const { articleId } = await writeNow(
      { siteId: site.id, itemId: it1.id, userId: user.id },
      { send, enabled: true },
    );

    const a = await reload(articles, articleId);
    expect(a).toMatchObject({ instant: "write_now", status: "researching" });
    expect(a.publishAt.getTime()).toBe(it1.scheduledPublishAt.getTime());
    expect((await reload(calendarItems, it1.id)).status).toBe("handed_off");
    expect(sent).toEqual([expect.objectContaining({ queue: QUEUES.ARTICLE_RESEARCH, articleId })]);
    const [ev] = await db()
      .select()
      .from(siteEvents)
      .where(and(eq(siteEvents.siteId, site.id), eq(siteEvents.code, "article_writing_now")));
    expect(ev.params).toMatchObject({
      first: false,
      byId: user.id,
      title: "przegląd pieca: poradnik",
    });
    const [audit] = await db()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.siteId, site.id), eq(auditLog.action, "article.write_now")));
    expect(audit).toMatchObject({ actorKind: "user", actorUserId: user.id });
  });

  it("is refused on Starter", async () => {
    const { site, user } = await activeSite({ plan: "starter" });
    const it1 = await item(site, "przegląd pieca");
    await expect(
      writeNow(
        { siteId: site.id, itemId: it1.id, userId: user.id },
        { send: fakeSend().send, enabled: true },
      ),
    ).rejects.toMatchObject({ code: "pro_only" });
    expect((await reload(calendarItems, it1.id)).status).toBe("scheduled");
  });

  it("refuses unapproved topics, topics of another site and a switched-off pipeline", async () => {
    const { site, user } = await activeSite();
    const other = await activeSite();
    const pending = await item(site, "przegląd pieca", { topicApproval: "pending" });
    const foreign = await item(other.site, "awaria pieca");
    const { send } = fakeSend();
    const call = (itemId, enabled = true) =>
      writeNow({ siteId: site.id, itemId, userId: user.id }, { send, enabled });

    await expect(call(pending.id)).rejects.toMatchObject({ code: "not_approved" });
    await expect(call(foreign.id)).rejects.toMatchObject({ code: "no_item" });
    await expect(call(pending.id, false)).rejects.toBeInstanceOf(WriteNowError);
    await expect(call(pending.id, false)).rejects.toMatchObject({ code: "pipeline_off" });
  });

  it("refuses a topic already handed off", async () => {
    const { site, user } = await activeSite();
    const it1 = await item(site, "przegląd pieca");
    const { send } = fakeSend();
    await writeNow({ siteId: site.id, itemId: it1.id, userId: user.id }, { send, enabled: true });
    await expect(
      writeNow({ siteId: site.id, itemId: it1.id, userId: user.id }, { send, enabled: true }),
    ).rejects.toMatchObject({ code: "not_scheduled" });
  });

  it("shows the button only on approved, editable topics with data", () => {
    const base = { status: "scheduled", editable: true, topicApproval: "approved", job: {} };
    expect(canWriteNow(base)).toBe(true);
    expect(canWriteNow({ ...base, topicApproval: "not_required" })).toBe(true);
    expect(canWriteNow({ ...base, topicApproval: "pending" })).toBe(false);
    expect(canWriteNow({ ...base, editable: false })).toBe(false);
    expect(canWriteNow({ ...base, job: null })).toBe(false);
    expect(canWriteNow({ ...base, status: "reserve" })).toBe(false);
  });
});

describe("first article at once (D125)", () => {
  it("writes the earliest approved topic once, on any plan", async () => {
    const { site, customerId } = await activeSite({ plan: "starter" });
    const later = await item(site, "awaria pieca", { writeIn: 12, publishIn: 16 });
    const pending = await item(site, "wymiana pieca", {
      writeIn: 2,
      publishIn: 6,
      topicApproval: "pending",
    });
    const first = await item(site, "przegląd pieca", { writeIn: 5, publishIn: 9 });
    const { sent, send } = fakeSend();

    expect(await writeFirstArticles({ send, enabled: true })).toBe(1);
    const [a] = await db().select().from(articles).where(eq(articles.siteId, site.id));
    expect(a).toMatchObject({ calendarItemId: first.id, instant: "first" });
    expect(sent).toHaveLength(1);
    expect((await reload(customers, customerId)).firstArticleAt).toBeInstanceOf(Date);
    expect((await reload(calendarItems, later.id)).status).toBe("scheduled");
    expect((await reload(calendarItems, pending.id)).status).toBe("scheduled");
    const [ev] = await db()
      .select()
      .from(siteEvents)
      .where(and(eq(siteEvents.siteId, site.id), eq(siteEvents.code, "article_writing_now")));
    expect(ev.params).toMatchObject({ first: true });

    // Once per customer.
    expect(await writeFirstArticles({ send, enabled: true })).toBe(0);
  });

  it("skips customers who already have an article", async () => {
    const { site } = await activeSite();
    const due = await item(site, "przegląd pieca", { writeIn: -0.1, publishIn: 3 });
    await item(site, "awaria pieca");
    const { send } = fakeSend();
    expect(await handOffItem(due.id, { send })).toMatchObject({ outcome: "handed_off" });

    expect(await writeFirstArticles({ send, enabled: true })).toBe(0);
  });

  it("waits while the pipeline is off, the topic awaits approval or access ended", async () => {
    const { site, customerId } = await activeSite();
    const pending = await item(site, "przegląd pieca", { topicApproval: "pending" });
    const { send } = fakeSend();
    expect(await writeFirstArticles({ send, enabled: false })).toBe(0);
    expect(await writeFirstArticles({ send, enabled: true })).toBe(0);

    await db()
      .update(calendarItems)
      .set({ topicApproval: "approved" })
      .where(eq(calendarItems.id, pending.id));
    await db()
      .update(customers)
      .set({ complimentaryUntil: new Date(now.getTime() - DAY) })
      .where(eq(customers.id, customerId));
    expect(await writeFirstArticles({ send, enabled: true })).toBe(0);

    await db()
      .update(customers)
      .set({ complimentaryUntil: new Date(now.getTime() + DAY) })
      .where(eq(customers.id, customerId));
    expect(await writeFirstArticles({ send, enabled: true, customerId })).toBe(1);
  });

  it("an instant handoff of a non-first kind can't claim a second first article", async () => {
    const { site } = await activeSite();
    const a = await item(site, "przegląd pieca");
    const b = await item(site, "awaria pieca", { writeIn: 11, publishIn: 15 });
    const { send } = fakeSend();
    expect(await handOffItem(a.id, { send, instant: "first" })).toMatchObject({
      outcome: "handed_off",
    });
    expect(await handOffItem(b.id, { send, instant: "first" })).toEqual({ outcome: "not_first" });
  });
});

describe("writeMode for instant articles", () => {
  it("Napisz teraz uses the direct API even when there is time for a batch", () => {
    const site = { publishDays: [2, 4], publishTime: "09:00", timezone: "Europe/Warsaw" };
    const article = { publishAt: new Date(now.getTime() + 20 * DAY) };
    expect(writeMode(article, site, now)).toBe("batch");
    expect(writeMode({ ...article, instant: "write_now" }, site, now)).toBe("sync");
  });

  it("the first article always takes the batch unless its date is under 36 h away (D136)", () => {
    const site = { publishDays: [2, 4], publishTime: "09:00", timezone: "Europe/Warsaw" };
    const at = (days) => ({ publishAt: new Date(now.getTime() + days * DAY), instant: "first" });
    expect(writeMode(at(20), site, now)).toBe("batch");
    expect(writeMode(at(2), site, now)).toBe("batch");
    expect(writeMode(at(1), site, now)).toBe("sync");
  });
});
