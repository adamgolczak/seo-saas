// Per-site access for team members (D139): every site (NULL) or chosen
// ones, set at invitation and changeable by the owner; site lookups, the
// connect grant and per-site e-mail recipients follow it.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { auditLog, authUsers, customerInvitations } from "@/db/schema/index.js";
import { ensureCustomerForUser, setComplimentary } from "@/lib/customers.js";
import {
  acceptInvitation,
  getMembership,
  grantMemberSite,
  inviteMember,
  listTeam,
  setMemberSites,
} from "@/lib/team.js";
import { createSite, getCustomerSite, listCustomerSites, scopeAllows } from "@/lib/sites.js";
import { customerRecipients } from "@/lib/notify/send.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";

vi.mock("@/jobs/producer.js", () => ({ sendJob: async () => "job-id" }));

beforeEach(resetDb);
afterAll(closeDb);

const db = () => getDb();
let n = 0;

async function login(values = {}) {
  n += 1;
  const [u] = await db()
    .insert(authUsers)
    .values({
      id: `sa${n}`,
      name: `Osoba ${n}`,
      email: `sa${n}@example.com`,
      emailVerified: true,
      ...values,
    })
    .returning();
  return u;
}

/** A Pro owner with three sites (limit skipped). */
async function setup() {
  const user = await login();
  const customerId = await ensureCustomerForUser(user);
  await setComplimentary({
    customerId,
    until: new Date(Date.now() + 30 * 86400_000),
    note: "test",
    adminUserId: user.id,
  });
  const sites = [];
  for (const url of ["https://a.pl", "https://b.pl", "https://c.pl"]) {
    sites.push(await createSite({ customerId, url, userId: user.id, skipLimit: true }));
  }
  return { owner: user, customerId, sites };
}

async function join(o, email, siteIds) {
  const sent = [];
  await inviteMember(
    { customerId: o.customerId, userId: o.owner.id, email, siteIds },
    { send: async (_q, d) => sent.push(d) },
  );
  const token = sent.at(-1).params.url.split("/zaproszenie/")[1];
  const user = await login({ email });
  await acceptInvitation({ token, user });
  return { user, job: sent.at(-1) };
}

const scopeOf = async (userId) => {
  const m = await getMembership(userId);
  return { customerId: m.customerId, siteIds: m.role === "owner" ? null : m.siteIds };
};

describe("per-site access", () => {
  it("invites to chosen sites: the e-mail lists them, joining copies them", async () => {
    const o = await setup();
    const [a, b, c] = o.sites;
    const { user, job } = await join(o, "m@firma.pl", [b.id, a.id, "not-a-uuid"]);
    expect(job.params.sites).toBe("a.pl, b.pl");
    expect((await getMembership(user.id)).siteIds).toEqual([a.id, b.id]);

    const scope = await scopeOf(user.id);
    expect((await listCustomerSites(scope)).map((s) => s.id)).toEqual([a.id, b.id]);
    expect(await getCustomerSite(scope, c.id)).toBeNull();
    expect((await getCustomerSite(scope, a.id))?.id).toBe(a.id);
    expect(scopeAllows(scope, c.id)).toBe(false);
  });

  it("every site (null) includes sites added later; the owner always sees all", async () => {
    const o = await setup();
    const { user } = await join(o, "m@firma.pl", null);
    const later = await createSite({
      customerId: o.customerId,
      url: "https://d.pl",
      userId: o.owner.id,
      skipLimit: true,
    });
    expect(await getCustomerSite(await scopeOf(user.id), later.id)).not.toBeNull();
    expect(await listCustomerSites(await scopeOf(o.owner.id))).toHaveLength(4);
  });

  it("refuses an empty choice and sites of another customer", async () => {
    const o = await setup();
    const other = await setup();
    await expect(
      inviteMember({
        customerId: o.customerId,
        userId: o.owner.id,
        email: "x@firma.pl",
        siteIds: [other.sites[0].id],
      }),
    ).rejects.toMatchObject({ code: "no_sites" });
    await expect(
      inviteMember({
        customerId: o.customerId,
        userId: o.owner.id,
        email: "x@firma.pl",
        siteIds: [],
      }),
    ).rejects.toMatchObject({ code: "no_sites" });
    expect(await db().select().from(customerInvitations)).toHaveLength(0);
  });

  it("the owner changes a member's sites (audited); members can't", async () => {
    const o = await setup();
    const [a, , c] = o.sites;
    const { user } = await join(o, "m@firma.pl", [a.id]);
    await setMemberSites({
      customerId: o.customerId,
      userId: o.owner.id,
      memberUserId: user.id,
      siteIds: [c.id],
    });
    expect((await getMembership(user.id)).siteIds).toEqual([c.id]);
    const team = await listTeam(o.customerId);
    expect(team.members.find((m) => m.userId === user.id).siteIds).toEqual([c.id]);
    const logs = await db().select().from(auditLog).where(eq(auditLog.action, "team.member_sites"));
    expect(logs).toHaveLength(1);

    await setMemberSites({
      customerId: o.customerId,
      userId: o.owner.id,
      memberUserId: user.id,
      siteIds: null,
    });
    expect((await getMembership(user.id)).siteIds).toBeNull();

    await expect(
      setMemberSites({
        customerId: o.customerId,
        userId: user.id,
        memberUserId: user.id,
        siteIds: null,
      }),
    ).rejects.toMatchObject({ code: "not_owner" });
    await expect(
      setMemberSites({
        customerId: o.customerId,
        userId: o.owner.id,
        memberUserId: o.owner.id,
        siteIds: [a.id],
      }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("a member with chosen sites gets a site they connect; one with every site stays as is", async () => {
    const o = await setup();
    const [a, b] = o.sites;
    const limited = await join(o, "l@firma.pl", [a.id]);
    const all = await join(o, "w@firma.pl", null);
    await grantMemberSite({ customerId: o.customerId, userId: limited.user.id, siteId: b.id });
    await grantMemberSite({ customerId: o.customerId, userId: limited.user.id, siteId: b.id });
    await grantMemberSite({ customerId: o.customerId, userId: all.user.id, siteId: b.id });
    expect((await getMembership(limited.user.id)).siteIds).toEqual([a.id, b.id]);
    expect((await getMembership(all.user.id)).siteIds).toBeNull();
  });

  it("per-site e-mails go only to people who see the site", async () => {
    const o = await setup();
    const [a, b] = o.sites;
    const limited = await join(o, "l@firma.pl", [a.id]);
    const all = await join(o, "w@firma.pl", null);
    const tx = db();
    const forA = await customerRecipients(tx, o.customerId, a.id);
    const forB = await customerRecipients(tx, o.customerId, b.id);
    const any = await customerRecipients(tx, o.customerId);
    expect(new Set(forA)).toEqual(new Set([o.owner.id, limited.user.id, all.user.id]));
    expect(new Set(forB)).toEqual(new Set([o.owner.id, all.user.id]));
    expect(any).toHaveLength(3);
  });
});
