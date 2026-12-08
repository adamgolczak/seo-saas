// Team members (D108, D122): invitations, seats per plan, joining at
// sign-up or when signed in, one customer per login (D34), removal, and
// names on what people did (approvals, edits, revision requests).
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import {
  authSessions,
  authUsers,
  customerInvitations,
  customerMembers,
  customers,
  emailLog,
  siteEvents,
} from "@/db/schema/index.js";
import { getAuth } from "@/lib/auth.js";
import { ensureCustomerForUser, setComplimentary } from "@/lib/customers.js";
import {
  acceptInvitation,
  cancelInvitation,
  findInvitation,
  getMembership,
  inviteMember,
  listTeam,
  removeMember,
  resendInvitation,
} from "@/lib/team.js";
import { approveArticle, saveCustomerVersion } from "@/lib/articles/review.js";
import { requestRevision } from "@/lib/articles/revision.js";
import { emailSend } from "@/jobs/handlers/email-send.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { reviewArticle } from "../helpers/review.js";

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
      id: `tu${n}`,
      name: `Osoba ${n}`,
      email: `osoba${n}@example.com`,
      emailVerified: true,
      ...values,
    })
    .returning();
  return u;
}

/** An owner whose customer is complimentary (= Pro, 5 seats) unless `pro: false`. */
async function owner({ pro = true } = {}) {
  const user = await login();
  const customerId = await ensureCustomerForUser(user);
  if (pro) {
    await setComplimentary({
      customerId,
      until: new Date(Date.now() + 30 * 86400_000),
      note: "test",
      adminUserId: user.id,
    });
  }
  return { user, customerId };
}

/** Invite and capture the link the e-mail would carry. */
async function invite(o, email, opts = {}) {
  const sent = [];
  const send = async (_queue, data) => sent.push(data);
  const res = await inviteMember(
    { customerId: o.customerId, userId: o.user.id, email },
    {
      send,
      ...opts,
    },
  );
  const token = sent.at(-1)?.params.url.split("/zaproszenie/")[1];
  return { ...res, token, job: sent.at(-1) };
}

describe("inviting", () => {
  it("stores a hashed single-use link and queues the e-mail to the address", async () => {
    const o = await owner();
    const { invitationId, token, job } = await invite(o, "  Anna@Firma.pl ");
    expect(token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    const [inv] = await db()
      .select()
      .from(customerInvitations)
      .where(eq(customerInvitations.id, invitationId));
    expect(inv).toMatchObject({ email: "anna@firma.pl", invitedBy: o.user.id, sentCount: 1 });
    expect(inv.tokenHash).not.toContain(token);
    expect(inv.expiresAt.getTime() - Date.now()).toBeGreaterThan(6.9 * 86400_000);
    expect(job).toMatchObject({
      kind: "team_invite",
      userId: null,
      params: expect.objectContaining({ invitationId, sentCount: 1, inviter: o.user.name }),
    });
    const logs = await db().select().from(emailLog).where(eq(emailLog.customerId, o.customerId));
    expect(logs).toEqual([expect.objectContaining({ kind: "team_invite", userId: null })]);
    expect((await findInvitation(token)).state).toBe("open");
  });

  it("is locked on a one-login plan and refused to members", async () => {
    const starter = await owner({ pro: false });
    await expect(invite(starter, "a@firma.pl")).rejects.toMatchObject({ code: "plan" });

    const o = await owner();
    const m = await login({ email: "m@firma.pl" });
    const { token } = await invite(o, "m@firma.pl");
    await acceptInvitation({ token, user: m });
    await expect(
      inviteMember({ customerId: o.customerId, userId: m.id, email: "x@firma.pl" }),
    ).rejects.toMatchObject({ code: "not_owner" });
  });

  it("counts the owner, members and waiting invitations against max_members (Pro: 5)", async () => {
    const o = await owner();
    for (const e of ["a", "b", "c", "d"]) await invite(o, `${e}@firma.pl`);
    expect((await listTeam(o.customerId)).seatsUsed).toBe(5);
    await expect(invite(o, "e@firma.pl")).rejects.toMatchObject({ code: "limit" });

    // A cancelled invitation frees its seat; an expired one does too.
    const team = await listTeam(o.customerId);
    await cancelInvitation({
      customerId: o.customerId,
      userId: o.user.id,
      invitationId: team.invitations[0].id,
    });
    await invite(o, "e@firma.pl");
    const later = new Date(Date.now() + 8 * 86400_000);
    expect((await listTeam(o.customerId, { now: later })).seatsUsed).toBe(1);
  });

  it("sends an open invitation again with a new link; the old one stops working", async () => {
    const o = await owner();
    const first = await invite(o, "a@firma.pl");
    const again = await invite(o, "A@firma.pl");
    expect(again).toMatchObject({ invitationId: first.invitationId, resent: true });
    expect(await findInvitation(first.token)).toBeNull();
    expect((await findInvitation(again.token)).state).toBe("open");

    const sent = [];
    await resendInvitation(
      { customerId: o.customerId, userId: o.user.id, invitationId: first.invitationId },
      { send: async (_q, d) => sent.push(d) },
    );
    expect(sent[0].params.sentCount).toBe(3);
  });

  it("refuses an address already in the team and a bad address", async () => {
    const o = await owner();
    await expect(invite(o, o.user.email.toUpperCase())).rejects.toMatchObject({
      code: "already_member",
    });
    await expect(invite(o, "nie-adres")).rejects.toMatchObject({ code: "bad_email" });
  });
});

describe("joining", () => {
  const signUp = (body) =>
    getAuth().api.signUpEmail({
      body: { name: "Nowa Osoba", password: "dlugie-haslo-123", acceptLegal: true, ...body },
    });

  it("signs up from the link: joins as member, verified, no own customer", async () => {
    const o = await owner();
    const { token } = await invite(o, "nowa@firma.pl");
    await signUp({ email: "nowa@firma.pl", inviteToken: token });
    const [u] = await db().select().from(authUsers).where(eq(authUsers.email, "nowa@firma.pl"));
    expect(u.emailVerified).toBe(true);
    expect(await getMembership(u.id)).toEqual({
      customerId: o.customerId,
      role: "member",
      siteIds: null,
    });
    expect((await findInvitation(token)).state).toBe("accepted");
    expect(await db().select().from(customers)).toHaveLength(1);
  });

  it("refuses a sign-up with a link for another address or a dead link", async () => {
    const o = await owner();
    const { token } = await invite(o, "nowa@firma.pl");
    await expect(signUp({ email: "inna@firma.pl", inviteToken: token })).rejects.toMatchObject({
      body: expect.objectContaining({ code: "INVITE_INVALID" }),
    });
    await expect(signUp({ email: "nowa@firma.pl", inviteToken: "x" })).rejects.toMatchObject({
      body: expect.objectContaining({ code: "INVITE_INVALID" }),
    });
    expect(await db().select().from(authUsers).where(eq(authUsers.email, "inna@firma.pl"))).toEqual(
      [],
    );
  });

  it("lets a signed-in login without an account join; D34 blocks one that has an account", async () => {
    const o = await owner();
    const free = await login({ email: "wolna@firma.pl", emailVerified: false });
    const { token } = await invite(o, "wolna@firma.pl");
    expect(await acceptInvitation({ token, user: free })).toEqual({
      customerId: o.customerId,
      already: false,
    });
    expect(
      (await db().select().from(authUsers).where(eq(authUsers.id, free.id)))[0].emailVerified,
    ).toBe(true);
    // Using the same link again is fine for the same login only.
    expect(await acceptInvitation({ token, user: free })).toMatchObject({ already: true });

    const other = await owner({ pro: false });
    const second = await invite(o, other.user.email);
    expect((await findInvitation(second.token)).account).toMatchObject({ inOtherTeam: true });
    await expect(acceptInvitation({ token: second.token, user: other.user })).rejects.toMatchObject(
      { code: "other_customer" },
    );
  });

  it("refuses the wrong address, an expired, a cancelled link and a full team", async () => {
    const o = await owner();
    const a = await login({ email: "a@firma.pl" });
    const b = await login({ email: "b@firma.pl" });
    const { token, invitationId } = await invite(o, "a@firma.pl");
    await expect(acceptInvitation({ token, user: b })).rejects.toMatchObject({
      code: "wrong_email",
    });
    const later = new Date(Date.now() + 8 * 86400_000);
    await expect(acceptInvitation({ token, user: a }, { now: later })).rejects.toMatchObject({
      code: "expired",
    });
    await cancelInvitation({ customerId: o.customerId, userId: o.user.id, invitationId });
    await expect(acceptInvitation({ token, user: a })).rejects.toMatchObject({ code: "invalid" });

    // Plan lowered after the invitation went out: no seat left at acceptance.
    const next = await invite(o, "b@firma.pl");
    await db()
      .update(customers)
      .set({ complimentaryUntil: null })
      .where(eq(customers.id, o.customerId));
    await expect(acceptInvitation({ token: next.token, user: b })).rejects.toMatchObject({
      code: "limit",
    });
  });
});

describe("removing", () => {
  it("removes a member, signs them out; next visit they get an account of their own", async () => {
    const o = await owner();
    const m = await login({ email: "m@firma.pl" });
    const { token } = await invite(o, "m@firma.pl");
    await acceptInvitation({ token, user: m });
    await db()
      .insert(authSessions)
      .values({ id: "s1", token: "t1", userId: m.id, expiresAt: new Date(Date.now() + 86400_000) });

    await expect(
      removeMember({ customerId: o.customerId, userId: m.id, memberUserId: o.user.id }),
    ).rejects.toMatchObject({ code: "not_owner" });
    await expect(
      removeMember({ customerId: o.customerId, userId: o.user.id, memberUserId: o.user.id }),
    ).rejects.toMatchObject({ code: "not_found" });

    await removeMember({ customerId: o.customerId, userId: o.user.id, memberUserId: m.id });
    expect(await getMembership(m.id)).toBeNull();
    expect(await db().select().from(authSessions).where(eq(authSessions.userId, m.id))).toEqual([]);
    const own = await ensureCustomerForUser(m);
    expect(own).not.toBe(o.customerId);
    expect(await getMembership(m.id)).toEqual({ customerId: own, role: "owner", siteIds: null });
  });
});

describe("invitation e-mail", () => {
  const log = { info: vi.fn(), warn: vi.fn() };
  const statusOf = async (id) =>
    (await db().select().from(emailLog).where(eq(emailLog.id, id)))[0].status;

  it("goes to the address while it is the latest send of an open invitation", async () => {
    const o = await owner();
    const first = await invite(o, "a@firma.pl");
    const second = await invite(o, "a@firma.pl");
    const job = (data) => ({ id: "j", data });
    await emailSend(log)([job(first.job), job(second.job)]);
    expect(await statusOf(first.job.emailLogId)).toBe("pending");
    expect(await statusOf(second.job.emailLogId)).toBe("sent");
    expect(log.info).toHaveBeenCalledWith(
      "email (dev, not sent)",
      expect.objectContaining({
        to: "a@firma.pl",
        subject: `${o.user.name} zaprasza Cię do Artykułów SEO`,
      }),
    );
  });
});

describe("who did what", () => {
  const events = async (siteId) =>
    db()
      .select()
      .from(siteEvents)
      .where(and(eq(siteEvents.siteId, siteId)))
      .orderBy(desc(siteEvents.at));

  it("logs approvals, edits (one per hour per person) and revision requests with the name", async () => {
    const { site, user, article, version } = await reviewArticle();
    const edit = (base, body) =>
      saveCustomerVersion({
        siteId: site.id,
        articleId: article.id,
        baseVersionId: base.id,
        changes: { bodyMarkdown: body },
        userId: user.id,
      });
    const { version: v2 } = await edit(version, `${version.bodyMarkdown}\n\nJeden.`);
    const { version: v3 } = await edit(v2, `${version.bodyMarkdown}\n\nDwa.`);
    await approveArticle({
      siteId: site.id,
      articleId: article.id,
      versionId: v3.id,
      userId: user.id,
    });
    await requestRevision(
      {
        siteId: site.id,
        articleId: article.id,
        baseVersionId: v3.id,
        text: "Dodaj akapit o cenach przeglądu w Poznaniu.",
        userId: user.id,
      },
      { send: async () => {} },
    );
    const rows = (await events(site.id)).filter((e) =>
      ["article_edited", "article_approved", "revision_requested"].includes(e.code),
    );
    expect(rows.map((e) => e.code).sort()).toEqual([
      "article_approved",
      "article_edited",
      "revision_requested",
    ]);
    for (const e of rows) expect(e.params).toMatchObject({ by: user.name, byId: user.id });
    expect(rows.find((e) => e.code === "revision_requested").params.request).toContain(
      "akapit o cenach",
    );
  });
});
