// Signed plugin routes end to end (verify → handler → signed answer):
// staging copies and migrated clones (M2 review #2) can't check in, take
// commands or disconnect the live site.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { auditLog, outboxCommands, sites } from "@/db/schema/index.js";
import { POST as pull } from "@/app/api/plugin/v1/pull/route.js";
import { POST as disconnect } from "@/app/api/plugin/v1/disconnect/route.js";
import { sha256Hex, sign } from "@/lib/plugin/signing.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { connectedSite, pluginEnv, pluginRequest } from "../helpers/plugin.js";

beforeEach(resetDb);
afterAll(closeDb);

const siteRow = async (id) => (await getDb().select().from(sites).where(eq(sites.id, id)))[0];
const commandRow = async (id) =>
  (await getDb().select().from(outboxCommands).where(eq(outboxCommands.id, id)))[0];

/** Connected site with one pending sync_request (queued at connect). */
async function setup() {
  const ctx = await connectedSite({ url: "https://firma.pl" });
  const [cmd] = await getDb()
    .select()
    .from(outboxCommands)
    .where(eq(outboxCommands.siteId, ctx.siteId));
  // Last check-in an hour ago, so a new one is visible.
  await getDb()
    .update(sites)
    .set({ lastCheckinAt: new Date(Date.now() - 3600_000) })
    .where(eq(sites.id, ctx.siteId));
  return { ctx, cmd };
}

async function send(handler, route, body, ctx) {
  const req = pluginRequest(route, body, ctx);
  const res = await handler(req);
  const text = await res.text();
  // Every answer to a valid request is signed, bound to its nonce.
  const expected = sign(ctx.secret, {
    direction: "a2p-res",
    route,
    siteId: ctx.siteId,
    keyVersion: ctx.keyVersion,
    time: Number(res.headers.get("x-seoa-time")),
    nonce: req.headers.get("x-seoa-nonce"),
    bodyHash: sha256Hex(text),
  });
  expect(res.headers.get("x-seoa-signature")).toBe(expected);
  return { status: res.status, json: JSON.parse(text) };
}

describe("pull", () => {
  it("the connected address checks in and gets its commands", async () => {
    const { ctx, cmd } = await setup();
    const before = await siteRow(ctx.siteId);
    const r = await send(pull, "pull", { env: pluginEnv("https://firma.pl"), changes: [] }, ctx);
    expect(r.status).toBe(200);
    expect(r.json.commands.map((c) => c.id)).toEqual([cmd.id]);
    expect((await siteRow(ctx.siteId)).lastCheckinAt > before.lastCheckinAt).toBe(true);
  });

  it.each(["http://firma.pl", "https://www.firma.pl", "https://WWW.Firma.pl/"])(
    "the same site as %s still works",
    async (home) => {
      const { ctx } = await setup();
      const r = await send(pull, "pull", { env: pluginEnv(home), changes: [] }, ctx);
      expect(r.status).toBe(200);
      expect(r.json.commands).toHaveLength(1);
    },
  );

  it("another address gets site_moved: no check-in, no lease, no endpoint change", async () => {
    const { ctx, cmd } = await setup();
    const before = await siteRow(ctx.siteId);
    for (const home of ["https://staging.firma.pl", "https://firma.pl/blog"]) {
      const r = await send(pull, "pull", { env: pluginEnv(home), changes: [] }, ctx);
      expect(r).toEqual({ status: 409, json: { error: "site_moved" } });
    }
    const after = await siteRow(ctx.siteId);
    expect(after.lastCheckinAt).toEqual(before.lastCheckinAt);
    expect(after.wpEndpoints).toEqual(before.wpEndpoints);
    expect(await commandRow(cmd.id)).toMatchObject({ status: "pending", leaseCount: 0 });
    // Audited once per hour, not on every pull.
    const audit = await getDb()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.siteId, ctx.siteId), eq(auditLog.action, "site.url_mismatch")));
    expect(audit).toHaveLength(1);
    expect(audit[0].data).toEqual({
      home_url_key: "firma.pl",
      reported: "staging.firma.pl",
    });
  });

  it("a pull without a valid home URL is refused", async () => {
    const { ctx, cmd } = await setup();
    const r = await send(pull, "pull", { changes: [] }, ctx);
    expect(r).toEqual({ status: 400, json: { error: "bad_env" } });
    expect(await commandRow(cmd.id)).toMatchObject({ status: "pending" });
  });
});

describe("disconnect", () => {
  it("from another address is refused and the live site stays connected", async () => {
    const { ctx } = await setup();
    const r = await send(disconnect, "disconnect", { home_url: "https://staging.firma.pl/" }, ctx);
    expect(r).toEqual({ status: 409, json: { error: "site_moved" } });
    expect(await siteRow(ctx.siteId)).toMatchObject({ connectionStatus: "connected" });
  });

  it("from the connected address disconnects", async () => {
    const { ctx } = await setup();
    const r = await send(disconnect, "disconnect", { home_url: "http://www.firma.pl/" }, ctx);
    expect(r).toEqual({ status: 200, json: { ok: true } });
    expect(await siteRow(ctx.siteId)).toMatchObject({ connectionStatus: "disconnected" });
  });

  it("from plugin 0.1.0 (no home_url) still disconnects", async () => {
    const { ctx } = await setup();
    const r = await send(disconnect, "disconnect", {}, ctx);
    expect(r.status).toBe(200);
    expect(await siteRow(ctx.siteId)).toMatchObject({ connectionStatus: "disconnected" });
  });
});
