// Onboarding end to end against the database, with a fake website and a
// fake model: crawl → generate → versions, customer edits that always win,
// field runs, approval, presets, authors and the cost ledger.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  apiCalls,
  briefCustomerFields,
  briefRuns,
  briefVersions,
  priceBook,
  siteAuthors,
  siteEvents,
  sites,
  wpPosts,
  wpUsers,
} from "@/db/schema/index.js";
import { createSite } from "@/lib/sites.js";
import { applySyncPage } from "@/lib/plugin/sync.js";
import {
  BriefError,
  approveVersion,
  getLatestVersion,
  listAuthorCandidates,
  maybeStartOnboarding,
  renderBrief,
  runCrawl,
  runGenerate,
  saveCustomerField,
  saveGuidelines,
  setDefaultAuthor,
  startBriefRun,
  updateAuthor,
} from "@/lib/brief/runs.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { customerWithAccess } from "../helpers/plugin.js";

beforeEach(resetDb);
afterAll(closeDb);

const HOME = `<html><head><title>Hydro-Serwis</title></head><body>
<nav><a href="/kontakt/">Kontakt</a><a href="/uslugi/">Usługi</a><a href="/stary/">Stary</a></nav>
<main><h1>Hydraulik Poznań</h1><p>Awarie 24/7.</p></main><footer>tel. 600 100 200</footer></body></html>`;
const page = (h) =>
  `<html><head><title>${h}</title></head><body><main><h1>${h}</h1><p>Treść ${h}.</p></main></body></html>`;

function fakeSite(base = "https://hydro.pl") {
  const routes = {
    [`${base}/`]: { status: 200, html: HOME },
    [`${base}/kontakt/`]: { status: 200, html: page("Kontakt") },
    [`${base}/uslugi/`]: { status: 200, html: page("Usługi") },
    [`${base}/stary/`]: { status: 301, location: `${base}/uslugi/` },
    [`${base}/wp-sitemap.xml`]: { status: 200, html: "<!doctype html><html>404 theme page</html>" },
  };
  const calls = [];
  const request = async (url) => {
    calls.push(url);
    const r = routes[url] ?? { status: 404, html: "nope" };
    return {
      status: r.status,
      headers: r.location
        ? { location: r.location }
        : { "content-type": "text/html; charset=utf-8" },
      bytes: Buffer.from(r.html ?? ""),
    };
  };
  return { request, calls };
}

const F = (value, source = "site", confidence = "high") => ({ value, source, confidence });

function fakeModel(reply, usage = { input_tokens: 20_000, output_tokens: 4_000 }) {
  const sent = [];
  const sdk = {
    messages: {
      stream: (params) => {
        sent.push(params);
        return {
          finalMessage: async () => ({
            id: `msg_${sent.length}`,
            model: params.model,
            stop_reason: "end_turn",
            usage,
            content: [
              {
                type: "text",
                text:
                  "```json\n" +
                  JSON.stringify(typeof reply === "function" ? reply(params) : reply) +
                  "\n```",
              },
            ],
          }),
        };
      },
    },
  };
  return { sdk, sent };
}

const BRIEF = {
  version: 1,
  search: { country: F("PL", "inferred"), language: F("pl", "inferred"), location: F("Poznań") },
  business: { name: F("Hydro-Serwis"), summary: F("Hydraulik w Poznaniu.", "site", "medium") },
  tone: { address_form: F("informal", "inferred", "medium") },
  publishing: { approval: F("auto_after_days", "inferred"), auto_after_days: F(5, "inferred") },
  industry: { code: F("trades", "inferred"), preset_flags: { local_seo: true } },
  authors: [
    {
      wp_user_id: 2,
      name: "Jan Kowalski",
      role: "właściciel",
      expertise: F(["piece gazowe"], "inferred", "medium"),
      is_default: true,
    },
    { wp_user_id: 9, name: "Wymyślony autor", expertise: F(["x"]) }, // not a WordPress user
  ],
  questions: [{ field: "tone.address_form", question: "Piszemy na ty czy per Pan/Pani?" }],
  site_findings: [
    { finding: "Nie sprawdzono sitemapy ani danych strukturalnych.", url: "https://hydro.pl/" },
    { finding: "Strona kontaktowa jest bardzo krótka.", url: "https://hydro.pl/kontakt/" },
  ],
};

async function setup() {
  const { user, customerId } = await customerWithAccess();
  const site = await createSite({ customerId, url: "https://hydro.pl", userId: user.id });
  await getDb()
    .insert(wpUsers)
    .values([
      { siteId: site.id, wpUserId: 1, displayName: "admin", roles: ["administrator"] },
      {
        siteId: site.id,
        wpUserId: 2,
        displayName: "Jan Kowalski",
        roles: ["author"],
        bio: "Hydraulik od 2009",
      },
      // The plugin syncs everyone with edit_posts, custom roles included.
      { siteId: site.id, wpUserId: 3, displayName: "Sklep", roles: ["shop_manager"] },
    ]);
  await applySyncPage(site.id, {
    part: "posts",
    last: false,
    items: [
      { id: 10, type: "post", status: "publish", title: "Jak odpowietrzyć kaloryfer", author: 2 },
      { id: 11, type: "page", status: "publish", title: "Kontakt", author: 1 },
      { id: 12, type: "post", status: "draft", title: "Szkic", author: 2 },
    ],
  });
  await getDb()
    .insert(priceBook)
    .values([
      {
        provider: "anthropic",
        item: "claude-haiku-5-5",
        unit: "input_token",
        usdPerUnit: "0.0000001",
        validFrom: "2026-01-01",
        sourceUrl: "test",
      },
      {
        provider: "anthropic",
        item: "claude-haiku-5-5",
        unit: "output_token",
        usdPerUnit: "0.0000005",
        validFrom: "2026-01-01",
        sourceUrl: "test",
      },
    ]);
  return { user, customerId, site };
}

async function fullRun(siteId, model, { request = fakeSite().request, userId = null } = {}) {
  const { run } = await startBriefRun({ siteId, userId });
  await runCrawl(run.id, { request });
  return runGenerate(run.id, { sdk: model.sdk });
}

describe("full run", () => {
  it("crawls the site, calls the model with the skill input and stores a draft", async () => {
    const { site, customerId } = await setup();
    const web = fakeSite();
    const model = fakeModel(BRIEF);
    const { run } = await startBriefRun({ siteId: site.id });
    await runCrawl(run.id, { request: web.request });
    const [afterCrawl] = await getDb().select().from(briefRuns).where(eq(briefRuns.id, run.id));
    expect(afterCrawl.crawl.pages.map((p) => [p.type, p.url])).toEqual([
      ["home", "https://hydro.pl/"],
      ["contact", "https://hydro.pl/kontakt/"],
      ["service", "https://hydro.pl/uslugi/"],
    ]);
    expect(afterCrawl.crawl.findings.map((f) => f.code).sort()).toEqual([
      "no_schema",
      "sitemap_html",
    ]);

    await runGenerate(run.id, { sdk: model.sdk });
    const params = model.sent[0];
    expect(params.model).toBe("claude-haiku-5-5");
    expect(params.system.startsWith("---\nname: site-brief-builder")).toBe(true);
    const input = JSON.parse(params.messages[0].content);
    expect(input).toMatchObject({
      site_url: "https://hydro.pl",
      site_language: "pl",
      request: "full",
      existing_brief: null,
      customer_answers: {},
    });
    expect(input.wp_users.map((u) => u.id)).toEqual([1, 2, 3]);
    expect(input.wp_users[1]).toMatchObject({ posts: ["Jak odpowietrzyć kaloryfer"] });
    expect(input.wp_users[0].posts).toEqual([]);
    expect(input.pages[0].text).toContain("tel. 600 100 200");

    const v = await getLatestVersion(site.id);
    expect(v).toMatchObject({ versionNo: 1, origin: "ai_full", status: "draft" });
    expect(v.content.business.name.value).toBe("Hydro-Serwis");
    // The app's own checks replace the model's sitemap/schema remarks.
    expect(v.content.site_findings).toEqual([
      { code: "no_schema", url: "https://hydro.pl/" },
      { code: "sitemap_html", url: "https://hydro.pl/wp-sitemap.xml" },
      { finding: "Strona kontaktowa jest bardzo krótka.", url: "https://hydro.pl/kontakt/" },
    ]);

    const [done] = await getDb().select().from(briefRuns).where(eq(briefRuns.id, run.id));
    expect(done.status).toBe("done");
    const [call] = await getDb().select().from(apiCalls).where(eq(apiCalls.id, done.apiCallId));
    expect(call).toMatchObject({
      provider: "anthropic",
      purpose: "brief",
      customerId,
      outcome: "ok",
      modelServed: "claude-haiku-5-5",
    });
    expect(Number(call.costUsd)).toBeCloseTo(20_000 * 1e-7 + 4_000 * 5e-7, 10); // $0.004
    const fetches = await getDb()
      .select()
      .from(apiCalls)
      .where(and(eq(apiCalls.briefRunId, run.id), eq(apiCalls.purpose, "page_fetch")));
    expect(fetches.length).toBe(web.calls.length);
    expect(fetches.every((f) => Number(f.costUsd) === 0)).toBe(true);
    const evs = await getDb().select().from(siteEvents).where(eq(siteEvents.siteId, run.siteId));
    expect(evs.map((e) => e.code)).toEqual(["brief_ready"]);
  });

  it("switches detected presets on (never off) and builds authors from real WordPress authors", async () => {
    const { site } = await setup();
    await fullRun(site.id, fakeModel(BRIEF));
    const [s] = await getDb().select().from(sites).where(eq(sites.id, site.id));
    expect(s).toMatchObject({
      industryCode: "trades",
      presetLocalSeo: true,
      presetForceManualApproval: false,
    });
    const authors = await getDb().select().from(siteAuthors).where(eq(siteAuthors.siteId, site.id));
    expect(authors).toHaveLength(1); // the invented author (id 9) is dropped
    expect(authors[0]).toMatchObject({
      wpUserId: 2,
      expertise: ["piece gazowe"],
      isDefault: true,
      expertiseSource: "ai",
    });

    // A later run that says "general" switches nothing off.
    await fullRun(
      site.id,
      fakeModel({ ...BRIEF, industry: { code: F("general"), preset_flags: {} } }),
    );
    const [s2] = await getDb().select().from(sites).where(eq(sites.id, site.id));
    expect(s2.presetLocalSeo).toBe(true);
  });

  it("an approval preset sets manual approval as the default, once (D140)", async () => {
    const { site } = await setup();
    const church = { ...BRIEF, industry: { code: F("church"), preset_flags: {} } };
    await fullRun(site.id, fakeModel(church));
    const [s] = await getDb().select().from(sites).where(eq(sites.id, site.id));
    expect(s).toMatchObject({
      presetForceManualApproval: true,
      approvalMode: "always_manual",
      topicApprovalRequired: true,
    });

    // The customer goes automatic; a later run doesn't switch it back.
    await getDb()
      .update(sites)
      .set({ approvalMode: "auto_after_days", topicApprovalRequired: false })
      .where(eq(sites.id, site.id));
    await fullRun(site.id, fakeModel(church));
    const [s2] = await getDb().select().from(sites).where(eq(sites.id, site.id));
    expect(s2).toMatchObject({ approvalMode: "auto_after_days", topicApprovalRequired: false });
  });

  it("joins a running run instead of starting a second one, and onboarding starts only once", async () => {
    const { site } = await setup();
    const a = await maybeStartOnboarding(site.id);
    expect(a.existing).toBe(false);
    const b = await startBriefRun({ siteId: site.id });
    expect(b).toMatchObject({ existing: true, run: { id: a.run.id } });
    await getDb().update(briefRuns).set({ status: "failed" }).where(eq(briefRuns.id, a.run.id));
    expect(await maybeStartOnboarding(site.id)).toBeNull(); // the site has had a run
  });

  it("fails the step on a refusal or a cut-off reply", async () => {
    const { site } = await setup();
    const { run } = await startBriefRun({ siteId: site.id });
    await runCrawl(run.id, { request: fakeSite().request });
    const sdk = {
      messages: {
        stream: () => ({
          finalMessage: async () => ({
            id: "m",
            model: "claude-haiku-5-5",
            stop_reason: "refusal",
            stop_details: { category: null },
            usage: { input_tokens: 10, output_tokens: 0 },
            content: [],
          }),
        }),
      },
    };
    await expect(runGenerate(run.id, { sdk })).rejects.toMatchObject({
      permanent: true,
      code: "refusal",
    });
  });
});

describe("customer values always win", () => {
  it("keeps the customer's value through full and field re-runs", async () => {
    const { site, user } = await setup();
    await fullRun(site.id, fakeModel(BRIEF));
    await saveCustomerField({
      siteId: site.id,
      path: "business.name",
      value: "Hydro-Serwis Kowalski",
      userId: user.id,
    });
    await saveCustomerField({
      siteId: site.id,
      path: "tone.address_form",
      value: "formal",
      userId: user.id,
    });
    let v = await getLatestVersion(site.id);
    expect(v).toMatchObject({ versionNo: 3, origin: "customer_edit", status: "draft" });
    expect(v.content.business.name).toEqual({
      value: "Hydro-Serwis Kowalski",
      source: "customer",
      confidence: "high",
    });
    expect(v.content.questions).toEqual([]); // answered by the customer

    // Full re-run: the model gets the customer's answers and ignores them anyway.
    const model = fakeModel({
      ...BRIEF,
      business: { name: F("Inna nazwa"), summary: F("Nowy opis") },
    });
    await fullRun(site.id, model);
    const input = JSON.parse(model.sent[0].messages[0].content);
    expect(input.customer_answers).toEqual({
      "business.name": "Hydro-Serwis Kowalski",
      "tone.address_form": "formal",
    });
    expect(input.existing_brief.business.name.value).toBe("Hydro-Serwis Kowalski");
    v = await getLatestVersion(site.id);
    expect(v.content.business.name.value).toBe("Hydro-Serwis Kowalski");
    expect(v.content.tone.address_form.value).toBe("formal");
    expect(v.content.business.summary.value).toBe("Nowy opis");

    // Field run on another field: only that field changes.
    const { run } = await startBriefRun({ siteId: site.id, request: "field:business.summary" });
    await runGenerate(run.id, {
      sdk: fakeModel({ ...BRIEF, business: { name: F("X"), summary: F("Opis z pola") } }).sdk,
    });
    v = await getLatestVersion(site.id);
    expect(v.origin).toBe("ai_field");
    expect(v.content.business.summary.value).toBe("Opis z pola");
    expect(v.content.business.name.value).toBe("Hydro-Serwis Kowalski");
  });

  it("an AI run finishing after a customer save never loses the save", async () => {
    const { site, user } = await setup();
    await fullRun(site.id, fakeModel(BRIEF));
    const { run } = await startBriefRun({ siteId: site.id });
    await runCrawl(run.id, { request: fakeSite().request });
    // The customer saves while the model is working.
    await saveCustomerField({
      siteId: site.id,
      path: "location.areas",
      value: ["Poznań", "Swarzędz"],
      userId: user.id,
    });
    await runGenerate(run.id, { sdk: fakeModel(BRIEF).sdk });
    const v = await getLatestVersion(site.id);
    expect(v.content.location.areas).toMatchObject({
      value: ["Poznań", "Swarzędz"],
      source: "customer",
    });
  });

  it("regenerating a customer field is the customer's choice: their value is removed first", async () => {
    const { site, user } = await setup();
    await fullRun(site.id, fakeModel(BRIEF));
    await saveCustomerField({
      siteId: site.id,
      path: "business.name",
      value: "Moja nazwa",
      userId: user.id,
    });
    const { run } = await startBriefRun({
      siteId: site.id,
      request: "field:business.name",
      userId: user.id,
    });
    expect(
      await getDb()
        .select()
        .from(briefCustomerFields)
        .where(eq(briefCustomerFields.siteId, site.id)),
    ).toEqual([]);
    await runGenerate(run.id, {
      sdk: fakeModel({ ...BRIEF, business: { name: F("Hydro-Serwis s.c.") } }).sdk,
    });
    expect((await getLatestVersion(site.id)).content.business.name).toMatchObject({
      value: "Hydro-Serwis s.c.",
      source: "site",
    });
  });

  it("rejects values outside the field's type and paths outside the allow-list", async () => {
    const { site, user } = await setup();
    await fullRun(site.id, fakeModel(BRIEF));
    await expect(
      saveCustomerField({
        siteId: site.id,
        path: "tone.address_form",
        value: "casual",
        userId: user.id,
      }),
    ).rejects.toBeInstanceOf(BriefError);
    await expect(
      saveCustomerField({
        siteId: site.id,
        path: "industry.preset_flags",
        value: {},
        userId: user.id,
      }),
    ).rejects.toMatchObject({ code: "bad_field" });
    await expect(
      startBriefRun({ siteId: site.id, request: "field:industry.code" }),
    ).rejects.toMatchObject({ code: "bad_request" });
  });
});

describe("approval, guidelines and authors", () => {
  it("approving activates the brief, copies the approval settings and later customer edits stay approved", async () => {
    const { site, user } = await setup();
    await fullRun(site.id, fakeModel(BRIEF));
    const v1 = await getLatestVersion(site.id);
    await approveVersion({ siteId: site.id, versionId: v1.id, userId: user.id });
    let [s] = await getDb().select().from(sites).where(eq(sites.id, site.id));
    expect(s).toMatchObject({
      activeBriefVersionId: v1.id,
      status: "active",
      approvalMode: "auto_after_days",
      autoAfterDays: 5,
    });

    // Once approved, the approval mode is edited in Ustawienia, not here.
    await expect(
      saveCustomerField({
        siteId: site.id,
        path: "publishing.approval",
        value: "always_manual",
        userId: user.id,
      }),
    ).rejects.toMatchObject({ code: "bad_field" });

    const v2 = await saveCustomerField({
      siteId: site.id,
      path: "publishing.default_category",
      value: "Porady",
      userId: user.id,
    });
    expect(v2.status).toBe("approved");
    [s] = await getDb().select().from(sites).where(eq(sites.id, site.id));
    expect(s).toMatchObject({ activeBriefVersionId: v2.id, approvalMode: "auto_after_days" });
    const old = await getDb().select().from(briefVersions).where(eq(briefVersions.id, v1.id));
    expect(old[0].status).toBe("superseded");

    // A new AI run is a draft and doesn't replace the active brief.
    await fullRun(site.id, fakeModel(BRIEF));
    [s] = await getDb().select().from(sites).where(eq(sites.id, site.id));
    expect(s.activeBriefVersionId).toBe(v2.id);
    await expect(
      approveVersion({ siteId: site.id, versionId: v2.id, userId: user.id }),
    ).rejects.toMatchObject({ code: "stale" });
  });

  it("renders guidelines, presets and customer-owned author fields into the brief skills get", async () => {
    const { site, user } = await setup();
    await fullRun(site.id, fakeModel(BRIEF));
    await approveVersion({
      siteId: site.id,
      versionId: (await getLatestVersion(site.id)).id,
      userId: user.id,
    });
    await saveGuidelines({
      siteId: site.id,
      text: "Nie piszemy o cenach konkurencji.",
      userId: user.id,
    });
    const [author] = await getDb()
      .select()
      .from(siteAuthors)
      .where(eq(siteAuthors.siteId, site.id));
    await updateAuthor({
      siteId: site.id,
      authorId: author.id,
      expertise: ["kotły kondensacyjne"],
      styleNotes: "konkretnie",
    });

    // A later AI run must not overwrite the customer's author expertise.
    await fullRun(site.id, fakeModel(BRIEF));
    const [after] = await getDb().select().from(siteAuthors).where(eq(siteAuthors.id, author.id));
    expect(after).toMatchObject({
      expertise: ["kotły kondensacyjne"],
      expertiseSource: "customer",
      styleNotes: "konkretnie",
    });

    const b = await renderBrief(site.id);
    expect(b.guidelines).toBe("Nie piszemy o cenach konkurencji.");
    expect(b.industry.preset_flags).toEqual({ local_seo: true });
    expect(b.authors[0]).toMatchObject({
      wp_user_id: 2,
      expertise: { value: ["kotły kondensacyjne"], source: "customer" },
      is_default: true,
    });
    // Users who aren't authors yet are offered, custom roles included.
    expect((await listAuthorCandidates(site.id)).map((c) => c.wpUserId).sort()).toEqual([1, 3]);
    await expect(
      setDefaultAuthor({ siteId: site.id, authorId: "00000000-0000-0000-0000-000000000000" }),
    ).rejects.toMatchObject({ code: "no_author" });
  });

  it("keeps post authors when an older plugin syncs without them", async () => {
    const { site } = await setup();
    await applySyncPage(site.id, {
      part: "posts",
      last: false,
      items: [{ id: 10, type: "post", status: "publish", title: "Jak odpowietrzyć kaloryfer" }],
    });
    const [p] = await getDb().select().from(wpPosts).where(eq(wpPosts.wpPostId, 10));
    expect(p.authorWpUserId).toBe(2);
  });
});
