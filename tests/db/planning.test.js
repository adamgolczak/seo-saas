// Keyword planning end to end against the database, with fake DataForSEO
// data and a fake planner model: top-up → seeds → plan run → checkPlan gate
// (Haiku, then one Sonnet retry, D6) → keyword bank and calendar.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, asc, eq, sql } from "drizzle-orm";
import {
  apiCalls,
  auditLog,
  briefVersions,
  calendarItems,
  googleConnections,
  gscLists,
  keywords,
  moneyPagePhrases,
  planAttempts,
  planRuns,
  planningArchives,
  priceBook,
  seeds,
  siteEvents,
  sites,
} from "@/db/schema/index.js";
import {
  gatePlan,
  planningStopped,
  runPlan,
  runSeeds,
  runTopUp,
  seedResult,
  startManualRun,
} from "@/lib/planning/runs.js";
import { LIMITS, resetPlanLimits } from "@/lib/limits.js";
import { addCustomerTitle, listCalendar, restoreItem } from "@/lib/planning/calendar.js";
import { restartPlanning } from "@/lib/planning/restart.js";
import { getTopicMap } from "@/lib/planning/topic-map.js";
import { getOverview } from "@/lib/overview.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import {
  KEYWORDS,
  fakePlanner,
  fakeResearch,
  fakeSerp,
  plannedSite,
  validPlan,
} from "../helpers/planning.js";

beforeEach(async () => {
  await resetDb();
  const price = (item, unit, usdPerUnit) => ({
    provider: "anthropic",
    item,
    unit,
    usdPerUnit,
    validFrom: "2026-01-01",
    sourceUrl: "https://example.test/pricing",
  });
  await getDb()
    .insert(priceBook)
    .values([
      price("claude-haiku-5-5", "input_token", "0.0000001"),
      price("claude-haiku-5-5", "output_token", "0.0000005"),
      price("claude-sonnet-5-5", "input_token", "0.000002"),
      price("claude-sonnet-5-5", "output_token", "0.00001"),
    ]);
});
afterAll(closeDb);

const db = () => getDb();

const SEEDS_REPLY = {
  seeds: [
    { seed: "piec gazowy", reason: "usługa" },
    { seed: "serwis pieca Poznań", reason: "lokalnie" },
  ],
};

async function items(siteId) {
  return db()
    .select()
    .from(calendarItems)
    .where(eq(calendarItems.siteId, siteId))
    .orderBy(sql`${calendarItems.scheduledPublishAt} ASC NULLS LAST`, asc(calendarItems.id));
}

async function runOf(id) {
  const [r] = await db().select().from(planRuns).where(eq(planRuns.id, id));
  return r;
}

/** top-up → seeds → top-up → plan, with the planner answering `primaries`. */
async function planOnce(
  site,
  primaries,
  { research = fakeResearch().research, serp = fakeSerp().serp } = {},
) {
  const planner = fakePlanner((input) =>
    input.mode === "seeds" ? SEEDS_REPLY : validPlan(input, primaries),
  );
  let t = await runTopUp(site.id);
  if (t.started === "seeds") {
    await runSeeds(t.runId, { sdk: planner.sdk });
    t = await runTopUp(site.id);
  }
  expect(t.started).toBe("plan");
  const result = await runPlan(t.runId, { sdk: planner.sdk, research, serp });
  return { ...result, runId: t.runId, planner };
}

const eventsOf = (siteId) =>
  db().select().from(siteEvents).where(eq(siteEvents.siteId, siteId)).orderBy(asc(siteEvents.at));

describe("top-up, seeds and plan runs", () => {
  it("church sites get the evangelical preset in every planner call; others don't (D62)", async () => {
    const { site } = await plannedSite();
    const general = await planOnce(site, ["przegląd pieca gazowego"]);
    expect(general.planner.sent.length).toBeGreaterThanOrEqual(2);
    for (const p of general.planner.sent)
      expect(p.system).not.toContain('<file path="presets/church-evangelical.md">');

    const { site: church } = await plannedSite({ site: { industryCode: "church" } });
    const res = await planOnce(church, ["przegląd pieca gazowego"]);
    const modes = res.planner.sent.map((p) => JSON.parse(p.messages[0].content).mode);
    expect(modes).toEqual(expect.arrayContaining(["seeds", "plan"]));
    for (const p of res.planner.sent) {
      expect(p.system).toContain('<file path="presets/church-evangelical.md">');
      expect(p.system.indexOf('<file path="presets/church-evangelical.md">')).toBeGreaterThan(
        p.system.indexOf('<file path="references/output-format.md">'),
      );
    }
  });

  it("sends phrases near the first page to seeds and plan mode when Google is connected (D173)", async () => {
    const { site } = await plannedSite();
    const page = `${site.url.replace(/\/+$/, "")}/uslugi/`;
    await db().insert(googleConnections).values({
      siteId: site.id,
      customerId: site.customerId,
      status: "connected",
      property: "sc-domain:example.pl",
    });
    await db()
      .insert(gscLists)
      .values({
        siteId: site.id,
        periodStart: "2026-11-09",
        periodEnd: "2026-12-06",
        queries: [
          { query: "serwis pieca", clicks: 1, impressions: 80, position: 13.5, page },
          { query: "piec gazowy", clicks: 9, impressions: 300, position: 4, page },
        ],
        queryCount: 2,
        pages: [],
        pageCount: 0,
      });
    const res = await planOnce(site, ["przegląd pieca gazowego"]);
    const inputs = res.planner.sent.map((p) => JSON.parse(p.messages[0].content));
    const near = [{ query: "serwis pieca", position: 13.5, impressions: 80, page }];
    expect(inputs.find((i) => i.mode === "seeds").near_first_page).toEqual(near);
    expect(inputs.find((i) => i.mode === "plan").near_first_page).toEqual(near);
  });

  it("plans a fresh site: seeds, DataForSEO data, gate, bank and calendar", async () => {
    const { site } = await plannedSite();
    const { research, calls } = fakeResearch();
    const res = await planOnce(site, ["przegląd pieca gazowego", "jak często serwis pieca"], {
      research,
    });
    expect(res.status).toBe("ok");

    // The data was fetched once, for Poland/Polish, with the run attributed.
    expect(calls).toHaveLength(1);
    expect(calls[0].market).toMatchObject({
      locationCode: 2616,
      languageCode: "pl",
      serpLocationCode: 1011615,
    });
    expect(calls[0].meta.planRunId).toBe(res.runId);

    const run = await runOf(res.runId);
    expect(run).toMatchObject({ status: "ok", mode: "plan", dfsLocationCode: 2616 });
    expect(run.input.data_market).toEqual({ country: "PL", language: "pl" });
    expect(run.input.settings).toEqual({ max_new_items: 4, min_volume: 20, max_kd: 35 });

    const cal = await items(site.id);
    expect(cal).toHaveLength(2);
    for (const it of cal) {
      expect(it.status).toBe("scheduled");
      expect(it.origin).toBe("planner");
      expect(it.topicApproval).toBe("not_required");
      expect(it.job.id).toBe(it.id); // the writer gets the app's id
      expect(it.plannerJob.id).not.toBe(it.id);
      expect(it.writeStartAt.getTime()).toBeLessThan(it.scheduledPublishAt.getTime());
      expect(it.writeStartAt.getTime()).toBeGreaterThan(Date.now());
      // Tue or Thu 9:00 Warsaw (D9)
      const local = it.scheduledPublishAt.toLocaleString("en-GB", {
        timeZone: "Europe/Warsaw",
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
      expect(local).toMatch(/^(Tue|Thu) 09:00$/);
      // D136: writing starts a week earlier
      expect(it.scheduledPublishAt - it.writeStartAt).toBe(7 * 86_400_000);
    }

    const bank = await db().select().from(keywords).where(eq(keywords.siteId, site.id));
    expect(bank.map((k) => k.keyword).sort()).toEqual([
      "jak często serwis pieca",
      "przegląd pieca gazowego",
    ]);
    const k = bank.find((b) => b.keyword === "przegląd pieca gazowego");
    expect(k).toMatchObject({
      searchVolume: 590,
      keywordDifficulty: 18,
      cpc: "1.20",
      role: "primary",
      priority: 1,
    });
    const kNull = bank.find((b) => b.keyword === "jak często serwis pieca");
    expect(kNull.cpc).toBeNull(); // missing stays null ("brak danych")

    const [seed] = await db()
      .select()
      .from(seeds)
      .where(and(eq(seeds.siteId, site.id), eq(seeds.seed, run.seed)));
    expect(seed.lastResearchedAt).not.toBeNull();

    const calls2 = await db().select().from(apiCalls).where(eq(apiCalls.siteId, site.id));
    expect(calls2.map((c) => c.purpose).sort()).toEqual(["plan", "seeds"]);
    expect(calls2.every((c) => c.customerId === site.customerId && c.costUsd !== null)).toBe(true);

    // Dziennik pracy (D67): one event with the run's counts.
    const evs = await eventsOf(site.id);
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ code: "plan_done" });
    expect(evs[0].params).toMatchObject({ seed: run.seed, planned: 2, sameIntent: 0, covered: 0 });
  });

  it("puts jobs beyond the free slots into reserve and fills skipped slots from it", async () => {
    const { site } = await plannedSite({ site: { publishDays: [3] } }); // Wednesdays only
    const primaries = KEYWORDS.slice(0, 5).map((k) => k.keyword);
    const planner = fakePlanner((input) =>
      input.mode === "seeds" ? SEEDS_REPLY : { ...validPlan(input, primaries) },
    );
    let t = await runTopUp(site.id);
    await runSeeds(t.runId, { sdk: planner.sdk });
    t = await runTopUp(site.id);
    // max_new_items 4: ask for exactly 4 to pass the gate
    const research = fakeResearch().research;
    planner.sdk.messages.stream = fakePlanner((input) =>
      validPlan(input, primaries.slice(0, 4)),
    ).sdk.messages.stream;
    await runPlan(t.runId, { sdk: planner.sdk, research, serp: fakeSerp().serp });
    const cal = await items(site.id);
    const scheduled = cal.filter((i) => i.status === "scheduled");
    const reserve = cal.filter((i) => i.status === "reserve");
    expect(scheduled.length + reserve.length).toBe(4);
    // One seed: 2 dated (D61), the rest waits in reserve for another seed's topics.
    expect(scheduled.length).toBe(2);
    expect(reserve.length).toBe(2);
  });

  it("retries once on Sonnet with the gate's failures, then accepts", async () => {
    const { site } = await plannedSite();
    let n = 0;
    const planner = fakePlanner((input) => {
      if (input.mode === "seeds") return SEEDS_REPLY;
      n += 1;
      const plan = validPlan(input, ["przegląd pieca gazowego"]);
      if (n === 1) plan.new_items[0].search_volume = 9999; // invented number
      return plan;
    });
    let t = await runTopUp(site.id);
    await runSeeds(t.runId, { sdk: planner.sdk });
    t = await runTopUp(site.id);
    const res = await runPlan(t.runId, {
      sdk: planner.sdk,
      research: fakeResearch().research,
      serp: fakeSerp().serp,
    });
    expect(res.status).toBe("ok");

    const planCalls = planner.sent.filter((p) => JSON.parse(p.messages[0].content).mode === "plan");
    expect(planCalls.map((p) => p.model)).toEqual(["claude-haiku-5-5", "claude-sonnet-5-5"]);
    expect(planCalls[1].messages).toHaveLength(3);
    expect(planCalls[1].messages[1].role).toBe("assistant");
    expect(planCalls[1].messages[2].content).toMatch(/search_volume=9999 does not match data/);

    const attempts = await db()
      .select()
      .from(planAttempts)
      .where(eq(planAttempts.planRunId, t.runId))
      .orderBy(asc(planAttempts.attemptNo));
    expect(attempts.map((a) => [a.model, a.checkOk])).toEqual([
      ["claude-haiku-5-5", false],
      ["claude-sonnet-5-5", true],
    ]);
    const run = await runOf(t.runId);
    expect(run.acceptedAttemptId).toBe(attempts[1].id);
    expect((await items(site.id))[0].job.search_volume).toBe(590);
  });

  it("flags the run and plans nothing when both attempts fail the gate", async () => {
    const { site } = await plannedSite();
    const planner = fakePlanner((input) => {
      if (input.mode === "seeds") return SEEDS_REPLY;
      const plan = validPlan(input, ["przegląd pieca gazowego"]);
      plan.new_items[0].suggested_title = "Coś zupełnie innego — tytuł";
      return plan;
    });
    let t = await runTopUp(site.id);
    await runSeeds(t.runId, { sdk: planner.sdk });
    t = await runTopUp(site.id);
    const res = await runPlan(t.runId, {
      sdk: planner.sdk,
      research: fakeResearch().research,
      serp: fakeSerp().serp,
    });
    expect(res.status).toBe("failed_check");
    const run = await runOf(t.runId);
    expect(run.status).toBe("failed_check");
    expect(run.error).toMatch(/em dash|keyword missing/);
    expect(await items(site.id)).toHaveLength(0);
    expect(await db().select().from(keywords).where(eq(keywords.siteId, site.id))).toHaveLength(0);
    // The data was bought: the seed isn't researched again tomorrow.
    const [seed] = await db().select().from(seeds).where(eq(seeds.lastPlanRunId, t.runId));
    expect(seed.lastResearchedAt).not.toBeNull();
  });

  it("treats an unparseable reply as a failed attempt", async () => {
    const { site } = await plannedSite();
    const planner = fakePlanner((input, params, no) => {
      if (input.mode === "seeds") return SEEDS_REPLY;
      return params.model === "claude-haiku-5-5"
        ? "Przepraszam, nie mogę."
        : validPlan(input, ["awaria pieca gazowego"]);
    });
    let t = await runTopUp(site.id);
    await runSeeds(t.runId, { sdk: planner.sdk });
    t = await runTopUp(site.id);
    const res = await runPlan(t.runId, {
      sdk: planner.sdk,
      research: fakeResearch().research,
      serp: fakeSerp().serp,
    });
    expect(res.status).toBe("ok");
  });

  it("re-running a job reuses the fetched data (no second DataForSEO purchase)", async () => {
    const { site } = await plannedSite();
    const { research, calls } = fakeResearch();
    const planner = fakePlanner((input) =>
      input.mode === "seeds" ? SEEDS_REPLY : validPlan(input, ["awaria pieca gazowego"]),
    );
    let t = await runTopUp(site.id);
    await runSeeds(t.runId, { sdk: planner.sdk });
    t = await runTopUp(site.id);
    const broken = {
      messages: {
        stream: () => ({
          finalMessage: async () => {
            throw new Error("overloaded");
          },
        }),
      },
    };
    await expect(
      runPlan(t.runId, { sdk: broken, research, serp: fakeSerp().serp }),
    ).rejects.toThrow(/overloaded/);
    await runPlan(t.runId, { sdk: planner.sdk, research, serp: fakeSerp().serp });
    expect(calls).toHaveLength(1);
    expect((await runOf(t.runId)).status).toBe("ok");
  });

  it("never plans a query that is already on the calendar", async () => {
    const { site } = await plannedSite();
    await planOnce(site, ["przegląd pieca gazowego"]);
    // Second run proposes the same query in another word order.
    await db()
      .update(planRuns)
      .set({ createdAt: sql`now() - interval '2 days'` });
    const planner = fakePlanner((input) => {
      expect(input.queue.map((q) => q.primary_keyword)).toContain("przegląd pieca gazowego");
      const plan = validPlan(input, ["awaria pieca gazowego"]);
      return plan;
    });
    const t = await runTopUp(site.id);
    expect(t.started).toBe("plan");
    await runPlan(t.runId, {
      sdk: planner.sdk,
      research: fakeResearch().research,
      serp: fakeSerp().serp,
    });
    expect((await items(site.id)).map((i) => i.primaryKeyword).sort()).toEqual([
      "awaria pieca gazowego",
      "przegląd pieca gazowego",
    ]);
  });

  it("drops a topic with the same Google results as a live article; buys each SERP once (D64)", async () => {
    const { site } = await plannedSite();
    const urls = (tag) => Array.from({ length: 10 }, (_, i) => `https://www.${tag}${i}.pl/strona/`);
    await planOnce(site, ["przegląd pieca gazowego"], {
      serp: fakeSerp({ "przegląd pieca gazowego": urls("a") }).serp,
    });
    await db()
      .update(planRuns)
      .set({ createdAt: sql`now() - interval '2 days'` });
    const planner = fakePlanner((input) => {
      expect(input.queue[0]).toMatchObject({
        primary_keyword: "przegląd pieca gazowego",
        title: expect.any(String),
        secondary_keywords: expect.any(Array),
      });
      return validPlan(input, ["awaria pieca gazowego", "wymiana pieca gazowego koszt"]);
    });
    // 4 of 10 shared (www and trailing slash don't matter): same intent.
    const awaria = [
      ...urls("a")
        .slice(0, 4)
        .map((u) => u.replace("www.", "")),
      ...urls("b").slice(4),
    ];
    const { serp, calls } = fakeSerp({ "awaria pieca gazowego": awaria });
    const t = await runTopUp(site.id);
    const res = await runPlan(t.runId, {
      sdk: planner.sdk,
      research: fakeResearch().research,
      serp,
    });
    expect(res.status).toBe("ok");
    expect((await items(site.id)).map((i) => i.primaryKeyword).sort()).toEqual([
      "przegląd pieca gazowego",
      "wymiana pieca gazowego koszt",
    ]);
    expect((await runOf(t.runId)).error).toContain(
      "same intent or covered: awaria pieca gazowego ~ przegląd pieca gazowego (4/10)",
    );
    expect(calls.sort()).toEqual(["awaria pieca gazowego", "wymiana pieca gazowego koszt"]);
    const last = (await eventsOf(site.id)).at(-1);
    expect(last.code).toBe("plan_done");
    expect(last.params).toMatchObject({ planned: 1, sameIntent: 1 });
    expect(last.params.sameIntentExamples).toEqual([
      { keyword: "awaria pieca gazowego", with: expect.any(String) },
    ]);
  });

  it("a topic the site already ranks for is dropped; a run with nothing new is no_fit (D64)", async () => {
    const { site } = await plannedSite();
    const own = [
      `${site.url}/przeglad-pieca`,
      ...Array.from({ length: 9 }, (_, i) => `https://x${i}.pl/`),
    ];
    const res = await planOnce(site, ["przegląd pieca gazowego"], {
      serp: fakeSerp({ "przegląd pieca gazowego": own }).serp,
    });
    expect(res.status).toBe("no_fit");
    expect(await items(site.id)).toHaveLength(0);
    expect((await runOf(res.runId)).error).toContain("site ranks");
    const [ev] = await eventsOf(site.id);
    expect(ev.code).toBe("plan_no_fit");
    expect(ev.params.coveredExamples).toEqual([
      { keyword: "przegląd pieca gazowego", url: `${site.url}/przeglad-pieca` },
    ]);
  });

  it("an own title with the same intent is kept with a warning (D17, D64)", async () => {
    const { site, user } = await plannedSite();
    const urls = Array.from({ length: 10 }, (_, i) => `https://s${i}.pl/a`);
    await planOnce(site, ["przegląd pieca gazowego"], {
      serp: fakeSerp({ "przegląd pieca gazowego": urls }).serp,
    });
    const item = await addCustomerTitle({
      siteId: site.id,
      userId: user.id,
      title: "Jak często serwisować piec?",
    });
    const run = await startManualRun({ siteId: site.id, itemId: item.id, userId: user.id });
    const planner = fakePlanner((input) =>
      validPlan(input, ["jak często serwis pieca"], { title: input.manual.title }),
    );
    const res = await runPlan(run.id, {
      sdk: planner.sdk,
      research: fakeResearch().research,
      serp: fakeSerp({ "jak często serwis pieca": urls }).serp,
    });
    expect(res.status).toBe("ok");
    const [fresh] = await db().select().from(calendarItems).where(eq(calendarItems.id, item.id));
    expect(fresh.job).not.toBeNull();
    expect(fresh.warnings.map((w) => w.code)).toContain("same_intent");
  });

  it("a job retry after an accepted answer doesn't ask the model again", async () => {
    const { site } = await plannedSite();
    const planner = fakePlanner((input) =>
      input.mode === "seeds" ? SEEDS_REPLY : validPlan(input, ["przegląd pieca gazowego"]),
    );
    let t = await runTopUp(site.id);
    await runSeeds(t.runId, { sdk: planner.sdk });
    t = await runTopUp(site.id);
    const down = async () => {
      throw new Error("DataForSEO down");
    };
    await expect(
      runPlan(t.runId, { sdk: planner.sdk, research: fakeResearch().research, serp: down }),
    ).rejects.toThrow("DataForSEO down");
    const sentBefore = planner.sent.length;
    const res = await runPlan(t.runId, {
      sdk: planner.sdk,
      research: fakeResearch().research,
      serp: fakeSerp().serp,
    });
    expect(res.status).toBe("ok");
    expect(planner.sent.length).toBe(sentBefore);
  });

  it("caps plan runs per day", async () => {
    const { site } = await plannedSite();
    for (let i = 0; i < LIMITS.planRunsPerDay; i += 1) {
      await db()
        .insert(planRuns)
        .values({ siteId: site.id, mode: "plan", seed: `s${i}`, status: "ok" });
    }
    await db().insert(seeds).values({ siteId: site.id, seed: "nowy", queryKey: "nowy" });
    const t = await runTopUp(site.id);
    expect(t).toMatchObject({ started: null, reason: "capped", cap: "plan_day" });
  });

  it("an empty plan ends no_fit, doesn't count against the daily cap, and the next seed runs (D57)", async () => {
    const { site } = await plannedSite();
    // Today's useful runs are one short of the cap: a no_fit run must not use it up.
    for (let i = 0; i < LIMITS.planRunsPerDay - 1; i += 1) {
      await db()
        .insert(planRuns)
        .values({ siteId: site.id, mode: "plan", seed: `s${i}`, status: "ok" });
    }
    const res = await planOnce(site, []);
    expect(res.status).toBe("no_fit");
    expect((await runOf(res.runId)).status).toBe("no_fit");
    expect(await items(site.id)).toHaveLength(0);
    // The seed was bought: not researched again for 30 days.
    const [seed] = await db()
      .select()
      .from(seeds)
      .where(and(eq(seeds.siteId, site.id), eq(seeds.seed, (await runOf(res.runId)).seed)));
    expect(seed.lastResearchedAt).not.toBeNull();

    const next = await runTopUp(site.id, { reason: "after_no_fit" });
    expect(next.started).toBe("plan");
    expect((await runOf(next.runId)).seed).not.toBe((await runOf(res.runId)).seed);
  });

  it("caps no_fit runs on their own", async () => {
    const { site } = await plannedSite();
    for (let i = 0; i < LIMITS.emptyPlanRunsPerDay; i += 1) {
      await db()
        .insert(planRuns)
        .values({ siteId: site.id, mode: "plan", seed: `e${i}`, status: "no_fit" });
    }
    await db().insert(seeds).values({ siteId: site.id, seed: "nowy", queryKey: "nowy" });
    expect(await runTopUp(site.id)).toMatchObject({ started: null, cap: "empty_day" });
    expect(await planningStopped(site.id)).toBe("empty_day");
  });

  it("tells seeds mode which seeds fitted nothing", async () => {
    const { site } = await plannedSite();
    const empty = await planOnce(site, []);
    const second = await runTopUp(site.id);
    const planner = fakePlanner((input) =>
      input.mode === "seeds"
        ? { seeds: [{ seed: "nowy temat", reason: "x" }] }
        : validPlan(input, []),
    );
    await runPlan(second.runId, {
      sdk: planner.sdk,
      research: fakeResearch().research,
      serp: fakeSerp().serp,
    });
    // Both seeds researched, nothing fresh: the next top-up asks for new
    // seeds (yesterday's seeds run no longer counts against today's cap).
    await db()
      .update(planRuns)
      .set({ createdAt: sql`now() - interval '2 days'` })
      .where(and(eq(planRuns.siteId, site.id), eq(planRuns.mode, "seeds")));
    const t = await runTopUp(site.id);
    expect(t.started).toBe("seeds");
    await runSeeds(t.runId, { sdk: planner.sdk });
    const input = JSON.parse(planner.sent.at(-1).messages[0].content);
    expect(input.mode).toBe("seeds");
    const bySeed = Object.fromEntries(input.seeds_researched.map((s) => [s.seed, s.result]));
    expect(bySeed[(await runOf(empty.runId)).seed]).toBe("no_fit");
    expect(Object.values(bySeed)).toEqual(["no_fit", "no_fit"]);
  });

  it("admin reset: caps count only newer runs, old runs stay (D58)", async () => {
    const { site, user } = await plannedSite();
    for (let i = 0; i < LIMITS.planRunsPerDay; i += 1) {
      await db()
        .insert(planRuns)
        .values({ siteId: site.id, mode: "plan", seed: `s${i}`, status: "ok" });
    }
    await db().insert(seeds).values({ siteId: site.id, seed: "nowy", queryKey: "nowy" });
    expect(await runTopUp(site.id)).toMatchObject({ reason: "capped" });

    await expect(
      resetPlanLimits({ siteId: site.id, adminUserId: user.id, reason: " " }),
    ).rejects.toThrow(/reason/);
    await resetPlanLimits({ siteId: site.id, adminUserId: user.id, reason: "test po poprawkach" });
    const t = await runTopUp(site.id);
    expect(t.started).toBe("plan");
    const runs = await db().select().from(planRuns).where(eq(planRuns.siteId, site.id));
    expect(runs).toHaveLength(LIMITS.planRunsPerDay + 1);
    const [log] = await db()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.siteId, site.id), eq(auditLog.action, "site.plan_limits_reset")));
    expect(log).toMatchObject({ actorUserId: user.id, data: { reason: "test po poprawkach" } });
  });

  it("doesn't plan without access or an approved brief", async () => {
    const { site } = await plannedSite();
    await db().update(sites).set({ activeBriefVersionId: null }).where(eq(sites.id, site.id));
    expect(await runTopUp(site.id)).toEqual({ skipped: "no_brief" });
  });

  it("makes AI topics wait for approval on sites with manual approval (D20, D140)", async () => {
    const { site } = await plannedSite({
      site: {
        presetForceManualApproval: true,
        industryCode: "church",
        approvalMode: "always_manual",
        topicApprovalRequired: true,
      },
    });
    await planOnce(site, ["przegląd pieca gazowego"]);
    const [it] = await items(site.id);
    expect(it.topicApproval).toBe("pending");
    // Manual-approval sites: a week too (D136)
    expect(it.scheduledPublishAt - it.writeStartAt).toBe(7 * 86_400_000);
  });

  it("passes the customer's guidelines to the planner (D19)", async () => {
    const { site } = await plannedSite({ site: { guidelines: "Nie piszemy o konkurencji." } });
    const { planner } = await planOnce(site, ["awaria pieca gazowego"]);
    for (const p of planner.sent) {
      expect(JSON.parse(p.messages[0].content).brief.guidelines).toBe("Nie piszemy o konkurencji.");
    }
  });

  it("never sends the AI's guidelines draft to the planner (D57)", async () => {
    const { site } = await plannedSite();
    await db()
      .update(briefVersions)
      .set({
        content: sql`${briefVersions.content} || '{"proposed_guidelines": "Piszemy o Biblii."}'::jsonb`,
      })
      .where(eq(briefVersions.id, site.activeBriefVersionId));
    const { planner } = await planOnce(site, ["awaria pieca gazowego"]);
    for (const p of planner.sent) {
      const brief = JSON.parse(p.messages[0].content).brief;
      expect(brief).not.toHaveProperty("proposed_guidelines");
      expect(brief.guidelines).toBeNull();
    }
  });
});

describe("manual mode (customer titles, D17)", () => {
  it("keeps the title word for word and turns the customer's choices into warnings", async () => {
    const { site, user } = await plannedSite();
    await planOnce(site, ["przegląd pieca gazowego"]);
    const title = "Mój tytuł o przeglądzie pieca gazowego!";
    const item = await addCustomerTitle({
      siteId: site.id,
      userId: user.id,
      title,
      keyword: "przegląd pieca gazowego",
      notes: "Wspomnij o naszej promocji.",
    });
    expect(item).toMatchObject({
      origin: "customer",
      topicApproval: "approved",
      status: "scheduled",
    });
    expect(item.warnings.map((w) => w.code)).toContain("clash_item");

    const run = await startManualRun({ siteId: site.id, itemId: item.id, userId: user.id });
    const planner = fakePlanner((input) => {
      expect(input.mode).toBe("manual");
      expect(input.manual).toEqual({
        title,
        keyword: "przegląd pieca gazowego",
        notes: "Wspomnij o naszej promocji.",
      });
      expect(input.settings.max_new_items).toBe(1);
      // The model "improves" the title and the job clashes with the queue.
      return validPlan(input, ["przegląd pieca gazowego"], {
        title: "Przegląd pieca gazowego: lepszy tytuł",
      });
    });
    const { research, calls } = fakeResearch();
    const res = await runPlan(run.id, { sdk: planner.sdk, research, serp: fakeSerp().serp });
    expect(res.status).toBe("ok");
    expect(calls[0].limit).toBe(50); // smaller lookup for own titles (D51)
    expect(planner.sent).toHaveLength(1); // clash is a warning, not a retry

    const [fresh] = await db().select().from(calendarItems).where(eq(calendarItems.id, item.id));
    expect(fresh.customerTitle).toBe(title);
    expect(fresh.job.suggested_title).toBe(title);
    expect(fresh.job.id).toBe(item.id);
    expect(fresh.planRunId).toBe(run.id);
    expect(fresh.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining(["clash_item", "gate"]),
    );
  });

  it("marks the item when the manual plan fails twice", async () => {
    const { site, user } = await plannedSite();
    const item = await addCustomerTitle({
      siteId: site.id,
      userId: user.id,
      title: "Jak wybrać piec?",
    });
    const run = await startManualRun({ siteId: site.id, itemId: item.id, userId: user.id });
    const planner = fakePlanner(() => "nie JSON");
    const res = await runPlan(run.id, {
      sdk: planner.sdk,
      research: fakeResearch().research,
      serp: fakeSerp().serp,
    });
    expect(res.status).toBe("failed_check");
    const [fresh] = await db().select().from(calendarItems).where(eq(calendarItems.id, item.id));
    expect(fresh.job).toBeNull();
    expect(fresh.warnings.map((w) => w.code)).toContain("plan_failed");
    const [ev] = await eventsOf(site.id);
    expect(ev).toMatchObject({ code: "plan_failed", calendarItemId: item.id });
    expect(ev.params).toMatchObject({ title: "Jak wybrać piec?", reason: "check", manual: true });
  });

  it("monthly planning never changes customer items (D24)", async () => {
    const { site, user } = await plannedSite();
    const item = await addCustomerTitle({
      siteId: site.id,
      userId: user.id,
      title: "Własny temat o piecach",
    });
    await planOnce(site, ["awaria pieca gazowego", "wymiana pieca gazowego koszt"]);
    const [fresh] = await db().select().from(calendarItems).where(eq(calendarItems.id, item.id));
    expect(fresh.scheduledPublishAt).toEqual(item.scheduledPublishAt);
    expect(fresh.customerTitle).toBe("Własny temat o piecach");
    const all = await items(site.id);
    expect(new Set(all.map((i) => i.scheduledPublishAt?.getTime())).size).toBe(all.length);
  });
});

describe("seedResult", () => {
  it("maps a seed's last run to planned / no_fit / failed", () => {
    expect(seedResult({ status: "ok", placed: 2 })).toBe("planned");
    expect(seedResult({ status: "ok", placed: 0 })).toBe("no_fit"); // runs from before no_fit
    expect(seedResult({ status: "no_fit", placed: 0 })).toBe("no_fit");
    expect(seedResult({ status: "failed_check", placed: 0 })).toBe("failed");
    expect(seedResult({ status: null, placed: null })).toBe("failed");
  });
});

describe("gatePlan", () => {
  const input = {
    mode: "manual",
    keyword_data: KEYWORDS,
    paa_questions: [],
    queue: [{ id: "x", primary_keyword: "awaria pieca gazowego" }],
    settings: { max_new_items: 1 },
    seed: "x",
    data_market: {},
  };
  it("downgrades clashes in manual mode but keeps real failures", () => {
    const plan = validPlan(input, ["awaria pieca gazowego"], { title: "Inny tytuł" });
    const g = gatePlan(plan, input);
    expect(g.ok).toBe(true);
    expect(g.warnings.join("\n")).toMatch(/cannibalises/);
    plan.new_items[0].search_volume = 1;
    expect(gatePlan(plan, input).ok).toBe(false);
  });
  it("only warns in manual mode when the customer's topic is a phrase near the first page (D173)", () => {
    const near = [
      { query: "awaria pieca gazowego", position: 13, impressions: 50, page: "https://x.pl/" },
    ];
    const plan = validPlan(input, ["awaria pieca gazowego"], { title: "Inny tytuł" });
    const manual = { ...input, queue: [], near_first_page: near };
    const g = gatePlan(plan, manual);
    expect(g.ok).toBe(true);
    expect(g.warnings.join("\n")).toMatch(/near-first-page/);
    expect(gatePlan(plan, { ...manual, mode: "plan" }).ok).toBe(false);
  });
  it("fails clashes in plan mode", () => {
    const plan = validPlan(input, ["awaria pieca gazowego"]);
    expect(gatePlan(plan, { ...input, mode: "plan" }).ok).toBe(false);
  });
});

describe("clusters across plan runs", () => {
  it("a later run that names or attaches to an existing cluster joins it (no second pillar)", async () => {
    const { site } = await plannedSite();
    await planOnce(site, ["przegląd pieca gazowego"]);

    // Second run: same cluster name with another pillar, plus a cluster
    // attached to the first one under a new name (lifehouse, 2026-12-06).
    let bank = null;
    const planner = fakePlanner((input) => {
      bank = input.keyword_bank;
      const plan = validPlan(input, ["jak często serwis pieca", "awaria pieca gazowego"]);
      plan.clusters[0].name = "Klaster przegląd pieca gazowego";
      plan.new_items[0].cluster = plan.clusters[0].name;
      plan.clusters[1].name = "awarie";
      plan.clusters[1].attach_to_existing = "klaster przegląd pieca gazowego";
      plan.new_items[1].cluster = "awarie";
      return plan;
    });
    const t = await runTopUp(site.id);
    expect(t.started).toBe("plan");
    await runPlan(t.runId, {
      sdk: planner.sdk,
      research: fakeResearch().research,
      serp: fakeSerp().serp,
    });

    // The planner sees which cluster each researched phrase sits in.
    expect(bank).toContainEqual({
      keyword: "przegląd pieca gazowego",
      cluster: "klaster przegląd pieca gazowego",
    });

    const map = await getTopicMap(site.id);
    const named = map.filter((c) => c.name);
    expect(named).toHaveLength(1);
    expect(named[0].pillarKeyword).toBe("przegląd pieca gazowego");
    expect(named[0].keywords.map((k) => k.keyword).sort()).toEqual(
      ["awaria pieca gazowego", "jak często serwis pieca", "przegląd pieca gazowego"].sort(),
    );
    const its = (await items(site.id)).filter((i) => i.status !== "skipped");
    expect(new Set(its.map((i) => i.clusterId))).toEqual(new Set([named[0].id]));
  });
});

describe("admin restart of planning", () => {
  it("archives the bank and unwritten planner topics, keeps own titles, plans afresh", async () => {
    const { site, user } = await plannedSite();
    await planOnce(site, ["przegląd pieca gazowego", "jak często serwis pieca"]);
    const own = await addCustomerTitle({
      siteId: site.id,
      userId: user.id,
      title: "Nasz własny tytuł o piecach",
      keyword: "piec kondensacyjny czy tradycyjny",
    });
    const before = await items(site.id);
    const plannerIds = before.filter((i) => i.origin === "planner").map((i) => i.id);
    expect(plannerIds.length).toBeGreaterThan(0);

    await expect(
      restartPlanning({ siteId: site.id, adminUserId: user.id, reason: " " }),
    ).rejects.toThrow(/reason/);
    const res = await restartPlanning({
      siteId: site.id,
      adminUserId: user.id,
      reason: "Stare dane pomieszane",
    });
    expect(res.counts).toMatchObject({ topics: plannerIds.length, seeds: 2 });
    expect(res.counts.keywords).toBeGreaterThan(0);

    // Kept in the archive, gone from the live plan.
    const [arch] = await db()
      .select()
      .from(planningArchives)
      .where(eq(planningArchives.siteId, site.id));
    expect(arch.content.topics.map((t) => t.id).sort()).toEqual([...plannerIds].sort());
    expect(arch.content.keywords.length).toBe(res.counts.keywords);
    expect(await db().select().from(keywords).where(eq(keywords.siteId, site.id))).toHaveLength(0);
    expect(await db().select().from(seeds).where(eq(seeds.siteId, site.id))).toHaveLength(0);

    const after = await items(site.id);
    for (const i of after.filter((x) => plannerIds.includes(x.id))) {
      expect(i).toMatchObject({ status: "skipped", skipReason: "archived" });
      expect(i.scheduledPublishAt).toBeNull();
    }
    expect(after.find((i) => i.id === own.id).status).not.toBe("skipped");
    // Hidden from the customer's calendar and can't be restored.
    const cal = await listCalendar(site.id);
    expect(cal.skipped.map((i) => i.id)).not.toEqual(expect.arrayContaining([plannerIds[0]]));
    await expect(restoreItem({ siteId: site.id, itemId: plannerIds[0] })).rejects.toThrow();

    // Logged, caps restart, and the next top-up starts with seeds again.
    const log = await db().select().from(auditLog).where(eq(auditLog.siteId, site.id));
    expect(log.map((l) => l.action)).toContain("site.planning_restarted");
    const t = await runTopUp(site.id);
    expect(t.started).toBe("seeds");
  });
});

describe("Mapa tematów and money-page phrases (step 6b)", () => {
  it("stores the plan's money-page phrases (own host only) and maps clusters to topics", async () => {
    const { site } = await plannedSite();
    const planner = fakePlanner((input) => {
      if (input.mode === "seeds") return SEEDS_REPLY;
      const plan = validPlan(input, ["przegląd pieca gazowego"]);
      plan.clusters[0].keywords.push({
        keyword: "jak często serwis pieca",
        variants: [],
        intent: "informational",
        role: "primary",
        priority: 2,
        search_volume: 90,
        ai_search_volume: null,
        keyword_difficulty: 10,
        cpc: null,
        covered_by: null,
        skip_reason: null,
      });
      plan.money_page_opportunities = [
        {
          keyword: "hydraulik poznań cena",
          search_volume: 70,
          money_page: `${site.url.replace("https://", "https://www.")}/uslugi`,
          note: "fraza zakupowa",
        },
        { keyword: "awaria pieca gazowego", search_volume: 140, money_page: "https://obca.pl/x" },
      ];
      return plan;
    });
    let t = await runTopUp(site.id);
    await runSeeds(t.runId, { sdk: planner.sdk });
    t = await runTopUp(site.id);
    await runPlan(t.runId, {
      sdk: planner.sdk,
      research: fakeResearch().research,
      serp: fakeSerp().serp,
    });

    const phrases = await db()
      .select()
      .from(moneyPagePhrases)
      .where(eq(moneyPagePhrases.siteId, site.id));
    expect(phrases).toHaveLength(1);
    expect(phrases[0]).toMatchObject({
      keyword: "hydraulik poznań cena",
      searchVolume: 70,
      note: "fraza zakupowa",
      planRunId: t.runId,
    });

    const map = await getTopicMap(site.id);
    const c = map.find((x) => x.pillarKeyword === "przegląd pieca gazowego");
    expect(c).toMatchObject({ pillarVolume: 590, totalVolume: 680, gaps: 1 });
    expect(c.topics).toHaveLength(1);
    expect(c.topics[0].state).toBe("planned");
    expect(c.keywords.map((k) => [k.keyword, k.pillar, k.planned, k.gap])).toEqual([
      ["przegląd pieca gazowego", true, true, false],
      ["jak często serwis pieca", false, false, true],
    ]);

    // Przegląd (step 6c): the planned topic covers its phrase; nothing waits yet.
    const o = await getOverview(site.id);
    expect(o.publishedThisMonth).toBe(0);
    expect(o.coveredVolume).toBeGreaterThanOrEqual(590);
    expect(o.next?.itemId).toBe(c.topics[0].id);
    const key = (kw) => o.bank.find((k) => k.keyword === kw)?.queryKey;
    expect(o.ourKeys.has(key("przegląd pieca gazowego"))).toBe(true);
    expect(o.ourKeys.has(key("jak często serwis pieca"))).toBe(false);
  });
});
