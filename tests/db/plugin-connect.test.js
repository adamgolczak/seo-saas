// Connect flow: one-time code + PKCE, retry after a lost answer, URL binding,
// reconnect with a new key, URLs held by another customer (D43), IP-address
// URLs, site_offline incidents on reconnect / disconnect / archive, site limit.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import {
  auditLog,
  connectCodes,
  incidents,
  outboxCommands,
  siteCredentials,
  sites,
} from "@/db/schema/index.js";
import {
  challengeFor,
  createConnectCode,
  exchangeConnectCode,
  parseConnectRequest,
} from "@/lib/plugin/connect.js";
import { markStaleSites } from "@/lib/plugin/checkin.js";
import {
  archiveSite,
  createSite,
  disconnectSite,
  findOtherCustomerSiteByKey,
} from "@/lib/sites.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import {
  connectedSite,
  customerWithAccess,
  newInstallId,
  newVerifier,
  pluginEnv,
} from "../helpers/plugin.js";

beforeEach(resetDb);
afterAll(closeDb);

async function codeFor(c, site, url = site.url) {
  const verifier = newVerifier();
  const code = await createConnectCode({
    customerId: c.customerId,
    siteId: site.id,
    userId: c.user.id,
    siteUrl: url,
    codeChallenge: challengeFor(verifier),
  });
  return { code, verifier };
}

describe("exchangeConnectCode", () => {
  it("connects: secret, key version 1, site connected, first sync queued", async () => {
    const c = await customerWithAccess();
    const site = await createSite({ customerId: c.customerId, url: "https://www.Firma.pl/" });
    const { code, verifier } = await codeFor(c, site);
    const r = await exchangeConnectCode({
      code,
      verifier,
      installId: newInstallId(),
      env: pluginEnv("https://firma.pl"),
    });
    expect(r).toMatchObject({ siteId: site.id, keyVersion: 1, retried: false });
    expect(r.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const [s] = await getDb().select().from(sites).where(eq(sites.id, site.id));
    expect(s).toMatchObject({
      connectionStatus: "connected",
      homeUrlKey: "firma.pl",
      seoPlugin: "yoast",
    });
    expect(s.wpEndpoints.ajax).toBe("https://firma.pl/wp-admin/admin-ajax.php");
    const cmds = await getDb()
      .select()
      .from(outboxCommands)
      .where(eq(outboxCommands.siteId, site.id));
    expect(cmds.map((x) => x.kind)).toEqual(["sync_request"]);
    const [row] = await getDb().select().from(connectCodes);
    expect(row.codeHash).not.toEqual(Buffer.from(code)); // only the hash is stored
  });

  it("needs the PKCE verifier: a leaked code alone is useless", async () => {
    const c = await customerWithAccess();
    const site = await createSite({ customerId: c.customerId, url: "https://firma.pl" });
    const { code } = await codeFor(c, site);
    await expect(
      exchangeConnectCode({
        code,
        verifier: newVerifier(),
        installId: newInstallId(),
        env: pluginEnv(),
      }),
    ).rejects.toMatchObject({ code: "invalid_code" });
  });

  it("the same install may retry and gets the same secret; another install may not", async () => {
    const c = await customerWithAccess();
    const site = await createSite({ customerId: c.customerId, url: "https://firma.pl" });
    const { code, verifier } = await codeFor(c, site);
    const installId = newInstallId();
    const a = await exchangeConnectCode({ code, verifier, installId, env: pluginEnv() });
    const b = await exchangeConnectCode({ code, verifier, installId, env: pluginEnv() });
    expect(b).toMatchObject({ secret: a.secret, keyVersion: a.keyVersion, retried: true });
    await expect(
      exchangeConnectCode({ code, verifier, installId: newInstallId(), env: pluginEnv() }),
    ).rejects.toMatchObject({ code: "invalid_code" });
  });

  it("refuses an expired code", async () => {
    const c = await customerWithAccess();
    const site = await createSite({ customerId: c.customerId, url: "https://firma.pl" });
    const { code, verifier } = await codeFor(c, site);
    await getDb()
      .update(connectCodes)
      .set({ expiresAt: new Date(Date.now() - 1000) });
    await expect(
      exchangeConnectCode({ code, verifier, installId: newInstallId(), env: pluginEnv() }),
    ).rejects.toMatchObject({ code: "invalid_code" });
  });

  it("refuses a different WordPress than the one the customer approved", async () => {
    const c = await customerWithAccess();
    const site = await createSite({ customerId: c.customerId, url: "https://firma.pl" });
    const { code, verifier } = await codeFor(c, site);
    await expect(
      exchangeConnectCode({
        code,
        verifier,
        installId: newInstallId(),
        env: pluginEnv("https://firma.pl/blog"),
      }),
    ).rejects.toMatchObject({ code: "url_mismatch" });
  });

  it("reconnect creates key version 2 and revokes version 1", async () => {
    const ctx = await connectedSite();
    const { code, verifier } = await codeFor(ctx, ctx.site);
    const r = await exchangeConnectCode({
      code,
      verifier,
      installId: newInstallId(),
      env: pluginEnv(),
    });
    expect(r.keyVersion).toBe(2);
    const active = await getDb()
      .select()
      .from(siteCredentials)
      .where(and(eq(siteCredentials.siteId, ctx.siteId), isNull(siteCredentials.revokedAt)));
    expect(active.map((x) => x.secretVersion)).toEqual([2]);
  });
});

describe("a URL another customer holds (D43)", () => {
  /** Customer B approves and exchanges a code for the same WordPress as `first`. */
  async function otherCustomerConnects(url = "http://firma.pl") {
    const c2 = await customerWithAccess();
    const site2 = await createSite({ customerId: c2.customerId, url });
    const { code, verifier } = await codeFor(c2, site2);
    const attempt = exchangeConnectCode({
      code,
      verifier,
      installId: newInstallId(),
      env: pluginEnv(),
    });
    return { c2, site2, attempt };
  }

  const siteRow = async (id) => (await getDb().select().from(sites).where(eq(sites.id, id)))[0];
  const activeKeys = (siteId) =>
    getDb()
      .select()
      .from(siteCredentials)
      .where(and(eq(siteCredentials.siteId, siteId), isNull(siteCredentials.revokedAt)));

  it("another customer's connected row refuses the exchange and stays untouched", async () => {
    const first = await connectedSite({ url: "https://firma.pl" });
    const before = await siteRow(first.siteId);
    const { site2, attempt } = await otherCustomerConnects();
    await expect(attempt).rejects.toMatchObject({ code: "url_taken", status: 409 });

    expect(await siteRow(first.siteId)).toEqual(before);
    expect((await activeKeys(first.siteId)).map((k) => k.secretVersion)).toEqual([1]);
    // Nothing was written for the refused customer either.
    expect(await siteRow(site2.id)).toMatchObject({
      connectionStatus: "pending",
      homeUrlKey: null,
    });
    expect(await activeKeys(site2.id)).toEqual([]);
  });

  it.each(["stale", "disconnected"])("a %s row of another customer blocks too", async (status) => {
    const first = await connectedSite({ url: "https://firma.pl" });
    await getDb().update(sites).set({ connectionStatus: status }).where(eq(sites.id, first.siteId));
    const { attempt } = await otherCustomerConnects();
    await expect(attempt).rejects.toMatchObject({ code: "url_taken" });
    expect(await siteRow(first.siteId)).toMatchObject({
      connectionStatus: status,
      archivedAt: null,
    });
  });

  it("an archived row of another customer doesn't block", async () => {
    const first = await connectedSite({ url: "https://firma.pl" });
    await archiveSite({ siteId: first.siteId, adminUserId: first.user.id, reason: "test" });
    const { site2, attempt } = await otherCustomerConnects();
    await expect(attempt).resolves.toMatchObject({ siteId: site2.id, keyVersion: 1 });
  });

  it("a row of the same customer doesn't block; the duplicate is archived", async () => {
    const first = await connectedSite({ url: "https://firma.pl" });
    const dupe = await getDb()
      .insert(sites)
      .values({
        customerId: first.customerId,
        url: "https://firma.pl",
        name: "duplikat",
        homeUrlKey: "firma.pl",
        connectionStatus: "disconnected",
      })
      .returning();
    const { code, verifier } = await codeFor(first, first.site);
    const r = await exchangeConnectCode({
      code,
      verifier,
      installId: newInstallId(),
      env: pluginEnv(),
    });
    expect(r.keyVersion).toBe(2);
    expect(await siteRow(dupe[0].id)).toMatchObject({ status: "archived" });
    expect(await siteRow(first.siteId)).toMatchObject({ archivedAt: null });
  });

  it("findOtherCustomerSiteByKey only sees other customers' non-archived rows", async () => {
    const first = await connectedSite({ url: "https://firma.pl" });
    const c2 = await customerWithAccess();
    expect(await findOtherCustomerSiteByKey("firma.pl", first.customerId)).toBeNull();
    expect(await findOtherCustomerSiteByKey("firma.pl", c2.customerId)).toMatchObject({
      id: first.siteId,
    });
    expect(await findOtherCustomerSiteByKey(null, c2.customerId)).toBeNull();
  });
});

describe("IP-address site URLs (production)", () => {
  it("are refused by the exchange, createSite and the connect request", async () => {
    const c = await customerWithAccess();
    const site = await createSite({ customerId: c.customerId, url: "http://93.184.216.34" });
    const { code, verifier } = await codeFor(c, site);
    await expect(
      exchangeConnectCode({
        code,
        verifier,
        installId: newInstallId(),
        env: pluginEnv("http://93.184.216.34"),
        allowIpHost: false,
      }),
    ).rejects.toMatchObject({ code: "ip_host" });
    const c2 = await customerWithAccess();
    for (const url of ["http://10.0.0.5", "http://[::ffff:7f00:1]:8080"]) {
      await expect(
        createSite({ customerId: c2.customerId, url, allowIpHost: false }),
      ).rejects.toMatchObject({ code: "invalid_url" });
    }
  });
});

describe("site_offline incidents (M2 review #5)", () => {
  const openOffline = (siteId) =>
    getDb()
      .select()
      .from(incidents)
      .where(
        and(
          eq(incidents.siteId, siteId),
          eq(incidents.kind, "site_offline"),
          eq(incidents.status, "open"),
        ),
      );

  async function staleSite() {
    const ctx = await connectedSite();
    await getDb()
      .update(sites)
      .set({ lastCheckinAt: new Date(Date.now() - 7 * 3600_000) })
      .where(eq(sites.id, ctx.siteId));
    await markStaleSites();
    expect(await openOffline(ctx.siteId)).toHaveLength(1);
    return ctx;
  }

  it("a reconnect of a stale site resolves it", async () => {
    const ctx = await staleSite();
    const { code, verifier } = await codeFor(ctx, ctx.site);
    await exchangeConnectCode({ code, verifier, installId: newInstallId(), env: pluginEnv() });
    expect(await openOffline(ctx.siteId)).toEqual([]);
    const [s] = await getDb().select().from(sites).where(eq(sites.id, ctx.siteId));
    expect(s.connectionStatus).toBe("connected");
  });

  it("disconnecting resolves it", async () => {
    const ctx = await staleSite();
    await disconnectSite({ siteId: ctx.siteId, actorKind: "system", reason: "test" });
    expect(await openOffline(ctx.siteId)).toEqual([]);
  });

  it("archiving resolves it, revokes the key and writes the audit row", async () => {
    const ctx = await staleSite();
    const before = await archiveSite({ siteId: ctx.siteId, adminUserId: ctx.user.id, reason: "x" });
    expect(before.id).toBe(ctx.siteId);
    expect(await openOffline(ctx.siteId)).toEqual([]);
    const [s] = await getDb().select().from(sites).where(eq(sites.id, ctx.siteId));
    expect(s).toMatchObject({ status: "archived", connectionStatus: "disconnected" });
    const keys = await getDb()
      .select()
      .from(siteCredentials)
      .where(and(eq(siteCredentials.siteId, ctx.siteId), isNull(siteCredentials.revokedAt)));
    expect(keys).toEqual([]);
    const audit = await getDb()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.siteId, ctx.siteId), eq(auditLog.action, "site.archived")));
    expect(audit).toEqual([
      expect.objectContaining({ actorKind: "admin", actorUserId: ctx.user.id }),
    ]);
    // Archiving twice does nothing.
    expect(await archiveSite({ siteId: ctx.siteId, adminUserId: ctx.user.id })).toBeNull();
  });
});

describe("createSite", () => {
  it("enforces the plan's site limit (Starter: 1)", async () => {
    const c = await customerWithAccess();
    await createSite({ customerId: c.customerId, url: "https://a.pl" });
    await expect(
      createSite({ customerId: c.customerId, url: "https://b.pl" }),
    ).rejects.toMatchObject({
      code: "site_limit",
    });
  });
});

describe("parseConnectRequest", () => {
  const ok = {
    site_url: "https://firma.pl/",
    return_url: "https://www.firma.pl/wp-admin/admin-post.php?action=seoa_connect_callback",
    state: "s".repeat(32),
    challenge: challengeFor(newVerifier()),
  };
  it("accepts the plugin's parameters", () => {
    expect(parseConnectRequest(ok)).toMatchObject({ ok: true, siteUrl: "https://firma.pl" });
  });
  it("refuses a return URL on another host (the code would leak there)", () => {
    expect(parseConnectRequest({ ...ok, return_url: "https://evil.pl/x" })).toMatchObject({
      ok: false,
      error: "returnHost",
    });
  });
  it("refuses an IP-address site URL unless private site URLs are allowed", () => {
    const ip = { ...ok, site_url: "http://93.184.216.34/", return_url: "http://93.184.216.34/x" };
    expect(parseConnectRequest(ip, { allowIpHost: false })).toMatchObject({
      ok: false,
      error: "ipHost",
    });
    expect(parseConnectRequest(ip, { allowIpHost: true }).ok).toBe(true);
    expect(parseConnectRequest(ok, { allowIpHost: false }).ok).toBe(true);
  });
  it("refuses bad state or challenge", () => {
    expect(parseConnectRequest({ ...ok, state: "short" }).ok).toBe(false);
    expect(parseConnectRequest({ ...ok, challenge: "x" }).ok).toBe(false);
    expect(parseConnectRequest({ ...ok, return_url: "javascript:alert(1)" }).ok).toBe(false);
  });
});
