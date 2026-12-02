// Command outbox: leasing, acks, keep mode, retries, failure incidents,
// D23 baselines (refuse to overwrite WordPress edits) and the echo filter.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { incidents, outboxCommands, wpChangeReports, wpPosts, wpTerms } from "@/db/schema/index.js";
import {
  MAX_LEASES,
  ackCommand,
  enqueueCommand,
  leaseCommands,
  storeChangeReports,
} from "@/lib/plugin/outbox.js";
import { applySyncPage } from "@/lib/plugin/sync.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { connectedSite } from "../helpers/plugin.js";

beforeEach(resetDb);
afterAll(closeDb);

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

async function setup() {
  const ctx = await connectedSite();
  // Drop the connect-time sync_request so each test starts clean.
  await getDb().delete(outboxCommands).where(eq(outboxCommands.siteId, ctx.siteId));
  return ctx;
}

const enqueue = (siteId, kind, payload) =>
  getDb().transaction((tx) => enqueueCommand(tx, { siteId, kind, payload }));

describe("lease and ack", () => {
  it("hands out commands in order, once, and acks idempotently", async () => {
    const { siteId } = await setup();
    const a = await enqueue(siteId, "upsert_post", { ref: `test:${siteId}` });
    const b = await enqueue(siteId, "sync_request", {});
    const leased = await leaseCommands(siteId, { hasAccess: true });
    expect(leased.map((c) => c.id)).toEqual([a.id, b.id]);
    expect(await leaseCommands(siteId, { hasAccess: true })).toEqual([]); // leased, not expired

    const result = {
      wp_post_id: 42,
      status: "publish",
      permalink: "https://firma.pl/t/",
      modified_gmt: "2026-12-02 10:00:00",
      content_hash: HASH_A,
      terms: [{ taxonomy: "category", id: 7, name: "Porady", slug: "porady", parent: 0 }],
    };
    expect(await ackCommand(siteId, { command_id: a.id, ok: true, result })).toEqual({
      status: "acked",
    });
    expect(await ackCommand(siteId, { command_id: a.id, ok: true, result })).toMatchObject({
      duplicate: true,
    });

    const [post] = await getDb().select().from(wpPosts).where(eq(wpPosts.wpPostId, 42));
    expect(post).toMatchObject({ permalink: "https://firma.pl/t/", contentHash: HASH_A });
    const terms = await getDb().select().from(wpTerms).where(eq(wpTerms.siteId, siteId));
    expect(terms.map((t) => t.name)).toEqual(["Porady"]);
  });

  it("re-leases a command whose lease expired", async () => {
    const { siteId } = await setup();
    const a = await enqueue(siteId, "sync_request", {});
    await leaseCommands(siteId, { hasAccess: true });
    await getDb()
      .update(outboxCommands)
      .set({ leaseExpiresAt: sql`now() - interval '1 second'` });
    const again = await leaseCommands(siteId, { hasAccess: true });
    expect(again.map((c) => c.id)).toEqual([a.id]);
  });

  it("keep mode (no access) hands out only sync requests", async () => {
    const { siteId } = await setup();
    await enqueue(siteId, "upsert_post", { ref: `test:${siteId}` });
    const s = await enqueue(siteId, "sync_request", {});
    const leased = await leaseCommands(siteId, { hasAccess: false });
    expect(leased.map((c) => c.id)).toEqual([s.id]);
  });

  it("a retryable error goes back to pending; too many attempts fail with an incident", async () => {
    const { siteId } = await setup();
    const a = await enqueue(siteId, "upsert_post", { ref: `test:${siteId}` });
    await leaseCommands(siteId, { hasAccess: true });
    const r = await ackCommand(siteId, {
      command_id: a.id,
      ok: false,
      error: { code: "media_download", retryable: true },
    });
    expect(r).toEqual({ status: "pending" });
    await getDb().update(outboxCommands).set({ leaseCount: MAX_LEASES });
    expect(await leaseCommands(siteId, { hasAccess: true })).toEqual([]);
    const [cmd] = await getDb().select().from(outboxCommands).where(eq(outboxCommands.id, a.id));
    expect(cmd.status).toBe("failed");
    const open = await getDb().select().from(incidents).where(eq(incidents.siteId, siteId));
    expect(open).toEqual([expect.objectContaining({ kind: "publish_failed", status: "open" })]);
  });

  it("a refusal because of a WordPress edit fails the command without an incident", async () => {
    const { siteId } = await setup();
    const a = await enqueue(siteId, "upsert_post", { ref: `test:${siteId}` });
    await leaseCommands(siteId, { hasAccess: true });
    const r = await ackCommand(siteId, {
      command_id: a.id,
      ok: false,
      error: { code: "changed_in_wp", retryable: false },
    });
    expect(r).toEqual({ status: "failed" });
    expect(await getDb().select().from(incidents)).toEqual([]);
  });

  it("refuses acks for another site's command", async () => {
    const one = await setup();
    const two = await connectedSite({ url: "https://inna.pl", customer: undefined });
    const a = await enqueue(one.siteId, "sync_request", {});
    expect(await ackCommand(two.siteId, { command_id: a.id, ok: true })).toEqual({
      error: "unknown_command",
    });
  });
});

describe("D23 baselines and change reports", () => {
  it("the next push expects the state of the last ack", async () => {
    const { siteId } = await setup();
    const ref = `test:${siteId}`;
    const a = await enqueue(siteId, "upsert_post", { ref });
    const [first] = await leaseCommands(siteId, { hasAccess: true });
    expect(first.expected).toBeNull(); // nothing known yet
    await ackCommand(siteId, {
      command_id: a.id,
      ok: true,
      result: { wp_post_id: 5, modified_gmt: "2026-12-02 10:00:00", content_hash: HASH_A },
    });
    await enqueue(siteId, "upsert_post", { ref });
    const [second] = await leaseCommands(siteId, { hasAccess: true });
    expect(second.expected).toEqual({
      wp_modified_gmt: "2026-12-02T10:00:00.000Z",
      content_hash: HASH_A,
    });
  });

  it("a WordPress edit becomes the new baseline; our own push is filtered as an echo", async () => {
    const { siteId } = await setup();
    const ref = `test:${siteId}`;
    const a = await enqueue(siteId, "upsert_post", { ref });
    await leaseCommands(siteId, { hasAccess: true });
    await ackCommand(siteId, {
      command_id: a.id,
      ok: true,
      result: { wp_post_id: 5, modified_gmt: "2026-12-02 10:00:00", content_hash: HASH_A },
    });

    const echo = {
      ref,
      wp_post_id: 5,
      modified_gmt: "2026-12-02 10:00:00",
      content_hash: HASH_A,
      status: "publish",
    };
    const edit = {
      ref,
      wp_post_id: 5,
      modified_gmt: "2026-12-02 11:00:00",
      content_hash: HASH_B,
      status: "publish",
      title: "Edited",
    };
    expect(await storeChangeReports(siteId, [echo, edit, edit])).toBe(2);
    const reports = await getDb()
      .select()
      .from(wpChangeReports)
      .orderBy(wpChangeReports.modifiedGmt);
    expect(reports.map((r) => r.ignoredReason)).toEqual(["own_push", "not_article"]);

    await enqueue(siteId, "upsert_post", { ref });
    const [next] = await leaseCommands(siteId, { hasAccess: true });
    expect(next.expected.content_hash).toBe(HASH_B);
  });

  it("a command created before a WordPress edit arrived still expects the old state", async () => {
    const { siteId } = await setup();
    const ref = `test:${siteId}`;
    const a = await enqueue(siteId, "upsert_post", { ref });
    await leaseCommands(siteId, { hasAccess: true });
    await ackCommand(siteId, {
      command_id: a.id,
      ok: true,
      result: { wp_post_id: 5, modified_gmt: "2026-12-02 10:00:00", content_hash: HASH_A },
    });
    await enqueue(siteId, "upsert_post", { ref }); // written before the edit is known
    await storeChangeReports(siteId, [
      {
        ref,
        wp_post_id: 5,
        modified_gmt: "2026-12-02 11:00:00",
        content_hash: HASH_B,
        status: "publish",
      },
    ]);
    const [next] = await leaseCommands(siteId, { hasAccess: true });
    expect(next.expected.content_hash).toBe(HASH_A); // the plugin will refuse and keep the edit
  });
});

describe("site sync", () => {
  it("upserts pages and marks rows missing from the final ID list as removed", async () => {
    const { siteId } = await setup();
    const post = (id, title) => ({
      id,
      type: "post",
      status: "publish",
      title,
      slug: `p${id}`,
      permalink: `https://firma.pl/p${id}/`,
      modified_gmt: "2026-12-01 08:00:00",
      content_hash: HASH_A,
    });
    expect(
      await applySyncPage(siteId, {
        part: "posts",
        items: [post(1, "A"), post(2, "B")],
        last: false,
      }),
    ).toMatchObject({ ok: true, count: 2 });
    await applySyncPage(siteId, {
      part: "posts",
      items: [post(3, "C")],
      last: true,
      all_ids: [1, 3],
    });
    const rows = await getDb()
      .select()
      .from(wpPosts)
      .where(eq(wpPosts.siteId, siteId))
      .orderBy(wpPosts.wpPostId);
    expect(rows.map((r) => [r.wpPostId, r.removedAt === null])).toEqual([
      [1, true],
      [2, false],
      [3, true],
    ]);

    await applySyncPage(siteId, {
      part: "terms",
      items: [
        {
          taxonomy: "category",
          id: 1,
          name: "Bez kategorii",
          slug: "bez-kategorii",
          parent: 0,
          count: 3,
        },
        { taxonomy: "post_tag", id: 9, name: "pompy", slug: "pompy", count: 1 },
      ],
      last: true,
      all_ids: { category: [1], post_tag: [9] },
    });
    await applySyncPage(siteId, {
      part: "users",
      items: [
        {
          id: 2,
          display_name: "Anna Nowak",
          roles: ["author"],
          bio: "Pompy ciepła",
          profile_url: "https://firma.pl/author/anna/",
        },
      ],
      last: true,
      all_ids: [2],
    });
    const terms = await getDb().select().from(wpTerms).where(eq(wpTerms.siteId, siteId));
    expect(terms).toHaveLength(2);
  });

  it("rejects malformed pages", async () => {
    const { siteId } = await setup();
    expect(
      await applySyncPage(siteId, { part: "posts", items: [{ id: "x" }], last: true }),
    ).toEqual({ ok: false, error: "bad_sync_page" });
  });
});
