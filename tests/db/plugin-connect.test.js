// Connect flow: one-time code + PKCE, retry after a lost answer, URL binding,
// reconnect with a new key, archiving another live claim, site limit.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { connectCodes, outboxCommands, siteCredentials, sites } from "@/db/schema/index.js";
import {
  challengeFor,
  createConnectCode,
  exchangeConnectCode,
  parseConnectRequest,
} from "@/lib/plugin/connect.js";
import { createSite } from "@/lib/sites.js";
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

  it("proof of control wins: another customer's live claim on the URL is archived", async () => {
    const first = await connectedSite({ url: "https://firma.pl" });
    const c2 = await customerWithAccess();
    const site2 = await createSite({ customerId: c2.customerId, url: "http://firma.pl" });
    const { code, verifier } = await codeFor(c2, site2);
    await exchangeConnectCode({ code, verifier, installId: newInstallId(), env: pluginEnv() });
    const [old] = await getDb().select().from(sites).where(eq(sites.id, first.siteId));
    expect(old).toMatchObject({ status: "archived", connectionStatus: "disconnected" });
    expect(old.archivedAt).not.toBeNull();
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
  it("refuses bad state or challenge", () => {
    expect(parseConnectRequest({ ...ok, state: "short" }).ok).toBe(false);
    expect(parseConnectRequest({ ...ok, challenge: "x" }).ok).toBe(false);
    expect(parseConnectRequest({ ...ok, return_url: "javascript:alert(1)" }).ok).toBe(false);
  });
});
