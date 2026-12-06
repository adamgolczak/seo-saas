// Timing of the approval window (D94, M5 review #5 and #9): late calendar
// items move to the next free date instead of being written for a date they
// can't keep, a first draft always gets at least 24 h of review, and a
// withdrawn approval never comes back with a window that already ended.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  articleChecks,
  articles,
  articleVersions,
  calendarItems,
  researchPacks,
  siteEvents,
  sites,
} from "@/db/schema/index.js";
import { handOffItem, LATE_AFTER_MS } from "@/lib/articles/handoff.js";
import { passWithoutImage } from "@/lib/articles/image.js";
import { approveArticle, withdrawApproval } from "@/lib/articles/review.js";
import { REVIEW_GRACE_MS } from "@/lib/articles/status.js";
import { queryKey } from "@/lib/gates.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { plannedSite } from "../helpers/planning.js";
import { reviewArticle } from "../helpers/review.js";

beforeEach(resetDb);
afterAll(closeDb);

const db = () => getDb();
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const reload = async (table, id) => (await db().select().from(table).where(eq(table.id, id)))[0];
const noSend = async () => {};

async function activeSite() {
  const ctx = await plannedSite();
  await db().update(sites).set({ status: "active" }).where(eq(sites.id, ctx.site.id));
  return { ...ctx, site: await reload(sites, ctx.site.id) };
}

async function item(site, { writeAgo, publishIn, name = "przegląd pieca" }) {
  const now = Date.now();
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
      scheduledPublishAt: new Date(now + publishIn),
      writeStartAt: new Date(now - writeAgo),
    })
    .returning();
  return row;
}

describe("late items at handoff (D94)", () => {
  it("an item more than 12 h past its write start moves to the next free date", async () => {
    const { site } = await activeSite();
    const late = await item(site, { writeAgo: LATE_AFTER_MS + HOUR, publishIn: -2 * HOUR });
    const now = new Date();
    expect(await handOffItem(late.id, { send: noSend, now })).toEqual({ outcome: "moved_late" });
    const moved = await reload(calendarItems, late.id);
    expect(moved.status).toBe("scheduled");
    expect(moved.writeStartAt.getTime()).toBeGreaterThan(now.getTime());
    expect(moved.scheduledPublishAt.getTime()).toBeGreaterThan(now.getTime());
    expect(await db().select().from(articles)).toEqual([]);
    const [ev] = await db()
      .select()
      .from(siteEvents)
      .where(and(eq(siteEvents.siteId, site.id), eq(siteEvents.code, "topic_moved_late")));
    expect(ev.params).toMatchObject({ date: moved.scheduledPublishAt.toISOString() });
  });

  it("a few hours late is still written for its date", async () => {
    const { site } = await activeSite();
    const it = await item(site, { writeAgo: 3 * HOUR, publishIn: 2 * DAY });
    expect((await handOffItem(it.id, { send: noSend })).outcome).toBe("handed_off");
  });
});

describe("minimum review time", () => {
  it("a first draft that reaches review late still gets 24 h before auto-publishing", async () => {
    const { site } = await activeSite();
    const it = await item(site, { writeAgo: HOUR, publishIn: 2 * HOUR });
    await handOffItem(it.id, { send: noSend });
    const [a] = await db().select().from(articles).where(eq(articles.calendarItemId, it.id));
    const [pack] = await db()
      .insert(researchPacks)
      .values({ articleId: a.id, sourceMode: "mixed", serpNotes: "", sources: [], serpRaw: {} })
      .returning();
    await db()
      .update(articles)
      .set({ status: "writing", researchPackId: pack.id })
      .where(eq(articles.id, a.id));
    const [v] = await db()
      .insert(articleVersions)
      .values({
        articleId: a.id,
        versionNo: 1,
        origin: "ai_draft",
        title: "Przegląd pieca",
        bodyMarkdown: "Tekst.",
      })
      .returning();
    for (const kind of ["lint", "fact_check"]) {
      await db()
        .insert(articleChecks)
        .values({ articleVersionId: v.id, kind, ok: true, blocking: false });
    }
    const now = new Date();
    await passWithoutImage(a.id, v.id, "no key", { now });
    const after = await reload(articles, a.id);
    expect(after.status).toBe("in_review");
    expect(after.approvalDueAt.getTime()).toBe(now.getTime() + REVIEW_GRACE_MS);
  });

  it("withdrawing an approval after the date gives 24 h, not an ended window (M5 review #9)", async () => {
    const { site, user, article, version } = await reviewArticle();
    await approveArticle({
      siteId: site.id,
      articleId: article.id,
      versionId: version.id,
      userId: user.id,
    });
    // The site was offline, so the approved article is still waiting after its date.
    await db()
      .update(articles)
      .set({ publishAt: new Date(Date.now() - DAY) })
      .where(eq(articles.id, article.id));
    const now = new Date();
    await withdrawApproval({ siteId: site.id, articleId: article.id, userId: user.id }, { now });
    const a = await reload(articles, article.id);
    expect(a.status).toBe("in_review");
    expect(a.approvalDueAt.getTime()).toBe(now.getTime() + REVIEW_GRACE_MS);
  });
});
