// Plugin request signing (CLAUDE.md test list): valid, tampered body, old
// timestamp, replayed nonce, plus the PHP side producing the same signature.
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex, sign, signedHeaders, stringToSign } from "@/lib/plugin/signing.js";
import { signedResponse, verifyPluginRequest } from "@/lib/plugin/verify.js";
import { disconnectSite } from "@/lib/sites.js";
import { closeDb, resetDb } from "./helpers/db.js";
import { connectedSite, pluginEnv, pluginRequest } from "./helpers/plugin.js";

// Fixed vector shared with the PHP test below.
const VECTOR = {
  secret: "c2VjcmV0LXNlY3JldC1zZWNyZXQtc2VjcmV0LXNlY3I",
  direction: "p2a",
  route: "pull",
  siteId: "0193a2b4-1c2d-7e8f-9a0b-1c2d3e4f5a6b",
  keyVersion: 3,
  time: 1764667200,
  nonce: "AbCdEfGhIjKlMnOpQrStUvWx",
  body: '{"env":{"wp_version":"7.1.5"},"changes":[]}',
};

describe("signing (pure)", () => {
  it("builds the documented string and a stable signature", () => {
    const parts = { ...VECTOR, bodyHash: sha256Hex(VECTOR.body) };
    expect(stringToSign(parts)).toBe(
      [
        "seoa-v1",
        "p2a",
        "pull",
        VECTOR.siteId,
        "3",
        "1764667200",
        VECTOR.nonce,
        sha256Hex(VECTOR.body),
      ].join("\n"),
    );
    expect(sign(VECTOR.secret, parts)).toMatchInlineSnapshot(
      `"984ec27bd117dae7e2a292e767d8afde0608b8c55729e32e9972755d29957cb0"`,
    );
  });

  const php = spawnSync("php", ["-v"]).status === 0;
  it.runIf(php)("matches the plugin's PHP signer byte for byte", () => {
    const script = path.resolve("tests/php/signer-vector.php");
    const out = execFileSync("php", [script, JSON.stringify(VECTOR)], { encoding: "utf8" }).trim();
    expect(out).toBe(sign(VECTOR.secret, { ...VECTOR, bodyHash: sha256Hex(VECTOR.body) }));
  });
});

describe("verifyPluginRequest", () => {
  beforeEach(resetDb);
  afterAll(closeDb);

  it("accepts a valid request and returns the site", async () => {
    const ctx = await connectedSite();
    const v = await verifyPluginRequest(pluginRequest("pull", { a: 1 }, ctx), "pull");
    expect(v.ok).toBe(true);
    expect(v.siteId).toBe(ctx.siteId);
    expect(JSON.parse(v.body)).toEqual({ a: 1 });
  });

  it("rejects a tampered body", async () => {
    const ctx = await connectedSite();
    const req = pluginRequest("pull", { a: 1 }, ctx, { bodyOverride: JSON.stringify({ a: 2 }) });
    const v = await verifyPluginRequest(req, "pull");
    expect(v).toMatchObject({ ok: false, status: 401, error: "bad_signature" });
    expect(v.signer).toBeUndefined(); // never sign answers to unverified requests
  });

  it("rejects a request signed for another endpoint", async () => {
    const ctx = await connectedSite();
    const v = await verifyPluginRequest(
      pluginRequest("ack", {}, ctx, { signRoute: "pull" }),
      "ack",
    );
    expect(v).toMatchObject({ ok: false, error: "bad_signature" });
  });

  it("rejects an old timestamp (signed answer with server time)", async () => {
    const ctx = await connectedSite();
    const req = pluginRequest("pull", {}, ctx, { now: Date.now() - 301_000 });
    const v = await verifyPluginRequest(req, "pull");
    expect(v).toMatchObject({ ok: false, error: "stale_timestamp" });
    expect(v.signer).toBeDefined();
  });

  it("rejects a timestamp too far in the future", async () => {
    const ctx = await connectedSite();
    const v = await verifyPluginRequest(
      pluginRequest("pull", {}, ctx, { now: Date.now() + 301_000 }),
      "pull",
    );
    expect(v).toMatchObject({ ok: false, error: "stale_timestamp" });
  });

  it("rejects a replayed nonce", async () => {
    const ctx = await connectedSite();
    const nonce = "replay-nonce-1234567890";
    expect((await verifyPluginRequest(pluginRequest("pull", {}, ctx, { nonce }), "pull")).ok).toBe(
      true,
    );
    const again = await verifyPluginRequest(pluginRequest("pull", {}, ctx, { nonce }), "pull");
    expect(again).toMatchObject({ ok: false, error: "replayed_nonce" });
  });

  it("rejects a wrong secret, unknown site and missing headers", async () => {
    const ctx = await connectedSite();
    const wrong = await verifyPluginRequest(
      pluginRequest("pull", {}, { ...ctx, secret: "x".repeat(43) }),
      "pull",
    );
    expect(wrong.error).toBe("bad_signature");
    const unknown = await verifyPluginRequest(
      pluginRequest("pull", {}, { ...ctx, siteId: "0193a2b4-1c2d-7e8f-9a0b-1c2d3e4f5a6b" }),
      "pull",
    );
    expect(unknown.error).toBe("unknown_site");
    const bare = new Request("http://x/api/plugin/v1/pull", { method: "POST", body: "{}" });
    expect((await verifyPluginRequest(bare, "pull")).error).toBe("missing_headers");
  });

  it("answers key_revoked (signed) after the site is disconnected", async () => {
    const ctx = await connectedSite();
    await disconnectSite({ siteId: ctx.siteId, actorKind: "system", reason: "test" });
    const v = await verifyPluginRequest(pluginRequest("pull", {}, ctx), "pull");
    expect(v).toMatchObject({ ok: false, error: "key_revoked" });
    expect(v.signer).toBeDefined();
  });

  it("signs answers bound to the request nonce", async () => {
    const ctx = await connectedSite();
    const v = await verifyPluginRequest(pluginRequest("pull", {}, ctx), "pull");
    const res = signedResponse(v.signer, { json: { ok: true } });
    const body = await res.text();
    const expected = sign(ctx.secret, {
      direction: "a2p-res",
      route: "pull",
      siteId: ctx.siteId,
      keyVersion: ctx.keyVersion,
      time: Number(res.headers.get("x-seoa-time")),
      nonce: v.nonce,
      bodyHash: sha256Hex(body),
    });
    expect(res.headers.get("x-seoa-signature")).toBe(expected);
    expect(res.headers.get("x-seoa-nonce")).toBe(v.nonce);
  });

  it("app → plugin headers use direction a2p", () => {
    const h = signedHeaders({ ...VECTOR, direction: "a2p", route: "ping", body: "{}" });
    expect(h["x-seoa-signature"]).toBe(
      sign(VECTOR.secret, {
        ...VECTOR,
        direction: "a2p",
        route: "ping",
        time: Number(h["x-seoa-time"]),
        nonce: h["x-seoa-nonce"],
        bodyHash: sha256Hex("{}"),
      }),
    );
  });
});

// D142: the category commands travel only inside signed pulls and come back
// as signed acks, like every other command.
describe("category commands (upsert_category, delete_category)", () => {
  beforeEach(resetDb);

  async function signedCall(handler, route, body, ctx, opts) {
    const req = pluginRequest(route, body, ctx, opts);
    const res = await handler(req);
    const text = await res.text();
    return {
      status: res.status,
      json: JSON.parse(text),
      valid:
        res.headers.get("x-seoa-signature") ===
        sign(ctx.secret, {
          direction: "a2p-res",
          route,
          siteId: ctx.siteId,
          keyVersion: ctx.keyVersion,
          time: Number(res.headers.get("x-seoa-time")),
          nonce: req.headers.get("x-seoa-nonce"),
          bodyHash: sha256Hex(text),
        }),
    };
  }

  it("are handed out in a signed pull and acked through a signed request", async () => {
    const { POST: pull } = await import("@/app/api/plugin/v1/pull/route.js");
    const { POST: ack } = await import("@/app/api/plugin/v1/ack/route.js");
    const { saveCategory, deleteCategory } = await import("@/lib/categories.js");
    const { applySyncPage } = await import("@/lib/plugin/sync.js");
    const ctx = await connectedSite();
    const env = { ...pluginEnv("https://firma.pl"), plugin_version: "0.1.4" };
    // Check in on 0.1.4 (a sync is queued for the new version) and sync categories.
    await signedCall(pull, "pull", { env, changes: [] }, ctx);
    const porady = {
      taxonomy: "category",
      id: 5,
      name: "Porady",
      slug: "porady",
      parent: 0,
      count: 0,
      description: "",
      default: false,
    };
    await applySyncPage(ctx.siteId, {
      part: "terms",
      items: [porady],
      last: true,
      all_ids: { category: [5], post_tag: [] },
    });
    await saveCategory({ siteId: ctx.siteId, name: "Nowa" });
    await deleteCategory({ siteId: ctx.siteId, wpTermId: 5 });

    const r = await signedCall(pull, "pull", { env, changes: [] }, ctx);
    expect(r.valid).toBe(true);
    const cmds = r.json.commands.filter((c) => c.kind.endsWith("_category"));
    expect(cmds.map((c) => c.kind)).toEqual(["upsert_category", "delete_category"]);

    const nowa = { ...porady, id: 9, name: "Nowa", slug: "nowa" };
    // A tampered ack is refused and changes nothing.
    const bad = await signedCall(
      ack,
      "ack",
      { command_id: cmds[0].id, ok: true, result: { term: nowa, categories: [porady, nowa] } },
      ctx,
      { bodyOverride: JSON.stringify({ command_id: cmds[0].id, ok: false }) },
    );
    expect(bad).toMatchObject({ status: 401, valid: false });

    const a1 = await signedCall(
      ack,
      "ack",
      { command_id: cmds[0].id, ok: true, result: { term: nowa, categories: [porady, nowa] } },
      ctx,
    );
    expect(a1).toMatchObject({ status: 200, valid: true, json: { status: "acked" } });
    const a2 = await signedCall(
      ack,
      "ack",
      { command_id: cmds[1].id, ok: true, result: { deleted: 5, categories: [nowa] } },
      ctx,
    );
    expect(a2).toMatchObject({ status: 200, valid: true, json: { status: "acked" } });
  });
});
