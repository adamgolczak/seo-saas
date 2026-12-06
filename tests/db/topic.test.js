// Topic page data (ux-plan §3.5) and own sources (D18).
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  calendarItems,
  customerSources,
  keywordClusters,
  keywords,
  serpSnapshots,
} from "@/db/schema/index.js";
import { queryKey } from "@/lib/gates.js";
import {
  MAX_SOURCES,
  addSource,
  getTopic,
  removeSource,
  setSourceMode,
} from "@/lib/planning/topic.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { plannedSite } from "../helpers/planning.js";

beforeEach(resetDb);
afterAll(closeDb);

const db = () => getDb();
const DAY = 86_400_000;

async function topic({ writeIn = 10, warnings = [] } = {}) {
  const ctx = await plannedSite();
  const { site } = ctx;
  const [cluster] = await db()
    .insert(keywordClusters)
    .values({ siteId: site.id, name: "serwis pieca", pillarKeyword: "serwis pieca" })
    .returning();
  const kw = (keyword, searchVolume, keywordDifficulty, extra = {}) => ({
    siteId: site.id,
    clusterId: cluster.id,
    keyword,
    queryKey: queryKey(keyword),
    searchVolume,
    keywordDifficulty,
    ...extra,
  });
  await db()
    .insert(keywords)
    .values([
      kw("przegląd pieca gazowego", 590, 8, { cpc: "1.20", intent: "informational" }),
      kw("przegląd pieca cena", 320, 6),
      kw("jak często przegląd pieca", null, null),
    ]);
  const now = Date.now();
  const [item] = await db()
    .insert(calendarItems)
    .values({
      siteId: site.id,
      customerId: site.customerId,
      origin: "planner",
      primaryKeyword: "przegląd pieca gazowego",
      primaryQueryKey: queryKey("przegląd pieca gazowego"),
      clusterId: cluster.id,
      job: {
        primary_keyword: "przegląd pieca gazowego",
        secondary_keywords: ["przegląd pieca cena", "jak często przegląd pieca"],
        intent: "informational",
        is_pillar: true,
        suggested_title: "Przegląd pieca gazowego: jak często?",
        paa_questions: ["Ile trwa przegląd pieca?"],
      },
      warnings,
      status: "scheduled",
      scheduledPublishAt: new Date(now + (writeIn + 5) * DAY),
      writeStartAt: new Date(now + writeIn * DAY),
    })
    .returning();
  return { ...ctx, item };
}

const top = [
  "https://forum.muratordom.pl/a",
  "https://blog1.pl/a",
  "https://www.elektroda.pl/rtvforum/b",
  "https://www.onet.pl/c",
  "https://firma.pl/d",
  "https://mojblog.pl/e",
].map((url, i) => ({ position: i + 1, url, domain: new URL(url).hostname, title: `T${i}` }));

describe("getTopic", () => {
  it("builds metrics, reasons, phrases and the top 10 from stored data", async () => {
    const { site, item } = await topic();
    await db()
      .insert(serpSnapshots)
      .values({
        siteId: site.id,
        queryKey: queryKey("przegląd pieca gazowego"),
        keyword: "przegląd pieca gazowego",
        locationCode: 2616,
        languageCode: "pl",
        top,
        paa: ["Czy przegląd jest obowiązkowy?"],
      });
    const out = await getTopic(site.id, item.id);
    expect(out.item).toMatchObject({
      title: "Przegląd pieca gazowego: jak często?",
      editable: true,
    });
    expect(out).toMatchObject({ cluster: "serwis pieca", isPillar: true });
    expect(out.metrics).toEqual({
      keyword: "przegląd pieca gazowego",
      volume: 590,
      groupVolume: 910,
      kd: 8,
      intent: "informational",
      cpc: 1.2,
    });
    expect(out.reasons.map((r) => r.code)).toEqual([
      "easy",
      "serp_small",
      "demand_group",
      "profile",
      "no_clash",
    ]);
    expect(out.reasons.find((r) => r.code === "profile").topic).toBe("piece gazowe");
    expect(out.phrases.map((p) => [p.role, p.searchVolume])).toEqual([
      ["primary", 590],
      ["secondary", 320],
      ["secondary", null],
    ]);
    expect(out.serp.top.map((r) => r.type)).toEqual([
      "forum",
      "blog",
      "forum",
      "portal",
      null,
      "blog",
    ]);
    // The job's questions (what the FAQ will answer) win over the raw PAA.
    expect(out.paa).toEqual(["Ile trwa przegląd pieca?"]);
    expect(out.article).toBeNull();
  });

  it("claims no clash without a SERP check or with a same-intent warning", async () => {
    const { site, item } = await topic({ warnings: [{ code: "same_intent", title: "X" }] });
    let out = await getTopic(site.id, item.id);
    expect(out.serp).toBeNull();
    expect(out.reasons.map((r) => r.code)).not.toContain("no_clash");
    await db()
      .insert(serpSnapshots)
      .values({
        siteId: site.id,
        queryKey: queryKey("przegląd pieca gazowego"),
        keyword: "przegląd pieca gazowego",
        locationCode: 2616,
        languageCode: "pl",
        top,
      });
    out = await getTopic(site.id, item.id);
    expect(out.reasons.map((r) => r.code)).not.toContain("no_clash");
  });

  it("is null for another site's item", async () => {
    const { item } = await topic();
    const other = await plannedSite();
    expect(await getTopic(other.site.id, item.id)).toBeNull();
  });
});

describe("own sources", () => {
  it("adds links and texts up to 10, refuses bad input, keeps the mode honest", async () => {
    const { site, item } = await topic();
    const args = { siteId: site.id, itemId: item.id };
    await expect(setSourceMode({ ...args, sourceMode: "only_mine" })).rejects.toMatchObject({
      code: "no_sources",
    });
    const a = await addSource({ ...args, kind: "url", url: "gov.pl/web/przeglady" });
    expect(a).toMatchObject({ position: 1, url: "https://gov.pl/web/przeglady" });
    await expect(
      addSource({ ...args, kind: "url", url: "https://gov.pl/web/przeglady" }),
    ).rejects.toMatchObject({ code: "duplicate" });
    for (const url of ["javascript:alert(1)", "ftp://x.pl/a", "localhost", ""]) {
      await expect(addSource({ ...args, kind: "url", url })).rejects.toMatchObject({
        code: "bad_url",
      });
    }
    await expect(addSource({ ...args, kind: "text", text: "krótko" })).rejects.toMatchObject({
      code: "text_short",
    });
    await expect(
      addSource({ ...args, kind: "text", text: "a".repeat(20_001) }),
    ).rejects.toMatchObject({ code: "text_long" });
    const t = await addSource({
      ...args,
      kind: "text",
      text: "Nasz cennik przeglądów: przegląd pieca gazowego kosztuje 250 zł brutto.",
      title: "Cennik",
    });
    expect(t).toMatchObject({ position: 2, kind: "text", title: "Cennik" });

    await setSourceMode({ ...args, sourceMode: "only_mine" });
    for (let i = 3; i <= MAX_SOURCES; i += 1) {
      await addSource({ ...args, kind: "url", url: `https://zrodlo${i}.pl/` });
    }
    await expect(
      addSource({ ...args, kind: "url", url: "https://jedenasty.pl/" }),
    ).rejects.toMatchObject({ code: "too_many_sources" });

    // A freed position is reused.
    await removeSource({ ...args, sourceId: a.id });
    const again = await addSource({ ...args, kind: "url", url: "https://nowe.pl/" });
    expect(again.position).toBe(1);

    expect((await getTopic(site.id, item.id)).sources).toHaveLength(MAX_SOURCES);

    // Removing the last source turns "only mine" back to mixed.
    const rows = await db()
      .select()
      .from(customerSources)
      .where(eq(customerSources.calendarItemId, item.id));
    for (const r of rows) await removeSource({ ...args, sourceId: r.id });
    const [fresh] = await db().select().from(calendarItems).where(eq(calendarItems.id, item.id));
    expect(fresh.sourceMode).toBe("mixed");
  });

  it("is locked once writing has started", async () => {
    const { site, item } = await topic({ writeIn: -0.1 });
    await expect(
      addSource({ siteId: site.id, itemId: item.id, kind: "url", url: "https://a.pl/" }),
    ).rejects.toMatchObject({ code: "locked" });
  });
});
