// Team members (D108, D122): the owner invites people by e-mail into the
// customer account. Roles: `owner` (everything) and `member` (everything but
// billing, inviting, removing people and deleting the account). One customer
// per login stays (D34): an address that already belongs to another customer
// can't join. Seats (`plans.max_members`) count the owner, the members and
// the invitations still waiting. Every change is in `audit_log`.
// Per-site access (D139): `site_ids` NULL = every site (also later ones),
// a list = only those sites; set at invitation and changeable by the owner.
import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLog,
  authSessions,
  authUsers,
  customerInvitations,
  customerMembers,
  customers,
  emailLog,
  sites,
} from "../db/schema/index.js";
import { LIMITS, planLimits } from "./limits.js";
import { appLink, queueEmail, siteLabel } from "./notify/send.js";

export const INVITE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
export const INVITE_EMAIL_KIND = "team_invite";

export class TeamError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export const hashToken = (token) => createHash("sha256").update(String(token)).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");

/** Lower-case, trimmed address, or null when it doesn't look like one. */
export function normalizeEmail(value) {
  const email = String(value ?? "")
    .trim()
    .toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

/** { customerId, role, siteIds } of a login, or null (siteIds null = every site, D139). */
export async function getMembership(userId, db = getDb()) {
  const [m] = await db
    .select({
      customerId: customerMembers.customerId,
      role: customerMembers.role,
      siteIds: customerMembers.siteIds,
    })
    .from(customerMembers)
    .where(eq(customerMembers.userId, userId));
  return m ?? null;
}

/** The owner's name and e-mail (shown to members: billing is theirs). */
export async function getOwner(customerId, db = getDb()) {
  const [o] = await db
    .select({ userId: authUsers.id, name: authUsers.name, email: authUsers.email })
    .from(customerMembers)
    .innerJoin(authUsers, eq(authUsers.id, customerMembers.userId))
    .where(and(eq(customerMembers.customerId, customerId), eq(customerMembers.role, "owner")));
  return o ?? null;
}

/** Open = neither accepted nor cancelled; an open one past its date is "expired". */
export function invitationState(inv, now = new Date()) {
  if (!inv) return "invalid";
  if (inv.acceptedAt) return "accepted";
  if (inv.cancelledAt) return "cancelled";
  if (inv.expiresAt <= now) return "expired";
  return "open";
}

/** Members (owner first) and invitations still waiting, for "Zespół". */
export async function listTeam(customerId, { now = new Date(), db = getDb() } = {}) {
  // One after another: `db` may be a transaction (one connection).
  const members = await db
    .select({
      userId: customerMembers.userId,
      role: customerMembers.role,
      siteIds: customerMembers.siteIds,
      joinedAt: customerMembers.createdAt,
      name: authUsers.name,
      email: authUsers.email,
    })
    .from(customerMembers)
    .innerJoin(authUsers, eq(authUsers.id, customerMembers.userId))
    .where(eq(customerMembers.customerId, customerId))
    .orderBy(sql`${customerMembers.role} = 'owner' DESC`, asc(customerMembers.createdAt));
  const invitations = await db
    .select({
      id: customerInvitations.id,
      email: customerInvitations.email,
      siteIds: customerInvitations.siteIds,
      expiresAt: customerInvitations.expiresAt,
      lastSentAt: customerInvitations.lastSentAt,
      acceptedAt: customerInvitations.acceptedAt,
      cancelledAt: customerInvitations.cancelledAt,
    })
    .from(customerInvitations)
    .where(
      and(
        eq(customerInvitations.customerId, customerId),
        isNull(customerInvitations.acceptedAt),
        isNull(customerInvitations.cancelledAt),
      ),
    )
    .orderBy(asc(customerInvitations.createdAt));
  const limits = await planLimits(customerId, db);
  const waiting = invitations.filter((i) => i.expiresAt > now).length;
  return {
    members,
    invitations: invitations.map((i) => ({ ...i, expired: i.expiresAt <= now })),
    maxMembers: limits.maxMembers,
    seatsUsed: members.length + waiting,
  };
}

async function lockCustomer(tx, customerId) {
  const [c] = await tx
    .select({ id: customers.id, status: customers.status })
    .from(customers)
    .where(eq(customers.id, customerId))
    .for("update");
  if (!c || c.status !== "active") throw new TeamError("not_found");
  return c;
}

async function requireOwnerIn(tx, customerId, userId) {
  const [m] = await tx
    .select({ role: customerMembers.role })
    .from(customerMembers)
    .where(and(eq(customerMembers.customerId, customerId), eq(customerMembers.userId, userId)));
  if (m?.role !== "owner") throw new TeamError("not_owner");
}

/**
 * The owner's choice of sites, checked (D139): null = every site; a list is
 * kept to the customer's own non-archived sites, in their order, and must
 * not be empty (TeamError "no_sites").
 */
export async function cleanSiteIds(tx, customerId, siteIds) {
  if (siteIds == null) return null;
  const wanted = [...new Set(siteIds.map(String))].filter((id) => /^[0-9a-f-]{36}$/.test(id));
  if (!wanted.length) throw new TeamError("no_sites");
  const rows = await tx
    .select({ id: sites.id })
    .from(sites)
    .where(
      and(eq(sites.customerId, customerId), isNull(sites.archivedAt), inArray(sites.id, wanted)),
    )
    .orderBy(asc(sites.createdAt));
  if (!rows.length) throw new TeamError("no_sites");
  return rows.map((r) => r.id);
}

const audit = (tx, { customerId, userId, action, data }) =>
  tx.insert(auditLog).values({
    actorKind: "user",
    actorUserId: userId,
    customerId,
    action,
    data,
  });

/** Invitation e-mails queued for the customer in the last 24 h (new and resent). */
async function sentToday(tx, customerId, now) {
  const [row] = await tx
    .select({ n: sql`count(*)::int` })
    .from(emailLog)
    .where(
      and(
        eq(emailLog.customerId, customerId),
        eq(emailLog.kind, INVITE_EMAIL_KIND),
        gt(emailLog.createdAt, new Date(now.getTime() - DAY_MS)),
      ),
    );
  return row?.n ?? 0;
}

/** Queue the invitation e-mail; one per (invitation, send). */
async function queueInvite(tx, inv, token, inviterId, send) {
  const [inviter] = await tx
    .select({ name: authUsers.name })
    .from(authUsers)
    .where(eq(authUsers.id, inviterId));
  const siteRows = await tx
    .select({ name: sites.name, url: sites.url })
    .from(sites)
    .where(
      and(
        eq(sites.customerId, inv.customerId),
        isNull(sites.archivedAt),
        inv.siteIds?.length ? inArray(sites.id, inv.siteIds) : undefined,
      ),
    )
    .orderBy(asc(sites.createdAt));
  const siteList = siteRows.map(siteLabel).filter(Boolean).join(", ");
  await queueEmail(
    tx,
    {
      customerId: inv.customerId,
      userId: null,
      kind: INVITE_EMAIL_KIND,
      periodKey: `${inv.id}:${inv.sentCount}`,
      params: {
        invitationId: inv.id,
        sentCount: inv.sentCount,
        url: appLink(`/zaproszenie/${token}`),
        inviter: inviter?.name ?? "",
        sites: siteList,
        hasSites: siteList ? "yes" : "no",
        days: INVITE_DAYS,
      },
    },
    ...(send ? [send] : []),
  );
}

/**
 * Owner only: invite an address, to every site (siteIds null) or to chosen
 * ones (D139). An address with an invitation still open gets it again (new
 * link, new 7 days, the new choice of sites). Returns { invitationId, resent }.
 */
export async function inviteMember(
  { customerId, userId, email, siteIds = null },
  { now = new Date(), db = getDb(), send } = {},
) {
  const address = normalizeEmail(email);
  if (!address) throw new TeamError("bad_email");
  return db.transaction(async (tx) => {
    await lockCustomer(tx, customerId);
    await requireOwnerIn(tx, customerId, userId);
    const [member] = await tx
      .select({ userId: customerMembers.userId })
      .from(customerMembers)
      .innerJoin(authUsers, eq(authUsers.id, customerMembers.userId))
      .where(
        and(
          eq(customerMembers.customerId, customerId),
          sql`lower(${authUsers.email}) = ${address}`,
        ),
      );
    if (member) throw new TeamError("already_member");
    const chosen = await cleanSiteIds(tx, customerId, siteIds);

    const [open] = await tx
      .select()
      .from(customerInvitations)
      .where(
        and(
          eq(customerInvitations.customerId, customerId),
          sql`lower(${customerInvitations.email}) = ${address}`,
          isNull(customerInvitations.acceptedAt),
          isNull(customerInvitations.cancelledAt),
        ),
      );
    if (open) {
      await tx
        .update(customerInvitations)
        .set({ siteIds: chosen })
        .where(eq(customerInvitations.id, open.id));
      const inv = await refresh(
        tx,
        { ...open, siteIds: chosen },
        {
          userId,
          now,
          send,
          action: "team.invite_resent",
        },
      );
      return { invitationId: inv.id, resent: true };
    }

    const team = await listTeam(customerId, { now, db: tx });
    if (team.maxMembers <= 1) throw new TeamError("plan");
    if (team.seatsUsed >= team.maxMembers) throw new TeamError("limit");
    if ((await sentToday(tx, customerId, now)) >= LIMITS.invitesPerDay) {
      throw new TeamError("too_many");
    }
    const token = newToken();
    const [inv] = await tx
      .insert(customerInvitations)
      .values({
        customerId,
        email: address,
        tokenHash: hashToken(token),
        invitedBy: userId,
        expiresAt: new Date(now.getTime() + INVITE_DAYS * DAY_MS),
        lastSentAt: now,
        siteIds: chosen,
      })
      .returning();
    await audit(tx, {
      customerId,
      userId,
      action: "team.invited",
      data: { invitation: inv.id, email: address, sites: chosen },
    });
    await queueInvite(tx, inv, token, userId, send);
    return { invitationId: inv.id, resent: false };
  });
}

/** New token and 7 days for an open invitation, and the e-mail again. */
async function refresh(tx, inv, { userId, now, send, action }) {
  if ((await sentToday(tx, inv.customerId, now)) >= LIMITS.invitesPerDay) {
    throw new TeamError("too_many");
  }
  // An expired invitation holds no seat; sending it again takes one.
  if (inv.expiresAt <= now) {
    const team = await listTeam(inv.customerId, { now, db: tx });
    if (team.maxMembers <= 1) throw new TeamError("plan");
    if (team.seatsUsed >= team.maxMembers) throw new TeamError("limit");
  }
  const token = newToken();
  const [next] = await tx
    .update(customerInvitations)
    .set({
      tokenHash: hashToken(token),
      expiresAt: new Date(now.getTime() + INVITE_DAYS * DAY_MS),
      sentCount: sql`${customerInvitations.sentCount} + 1`,
      lastSentAt: now,
      invitedBy: userId,
    })
    .where(eq(customerInvitations.id, inv.id))
    .returning();
  await audit(tx, {
    customerId: inv.customerId,
    userId,
    action,
    data: { invitation: inv.id, email: inv.email },
  });
  await queueInvite(tx, next, token, userId, send);
  return next;
}

async function lockOpenInvitation(tx, customerId, invitationId) {
  const [inv] = await tx
    .select()
    .from(customerInvitations)
    .where(
      and(
        eq(customerInvitations.id, invitationId),
        eq(customerInvitations.customerId, customerId),
        isNull(customerInvitations.acceptedAt),
        isNull(customerInvitations.cancelledAt),
      ),
    )
    .for("update");
  if (!inv) throw new TeamError("not_found");
  return inv;
}

/** Owner only: send an open invitation again (the old link stops working). */
export async function resendInvitation(
  { customerId, userId, invitationId },
  { now = new Date(), db = getDb(), send } = {},
) {
  return db.transaction(async (tx) => {
    await lockCustomer(tx, customerId);
    await requireOwnerIn(tx, customerId, userId);
    const inv = await lockOpenInvitation(tx, customerId, invitationId);
    await refresh(tx, inv, { userId, now, send, action: "team.invite_resent" });
    return { ok: true };
  });
}

/** Owner only: cancel an open invitation; its link stops working. */
export async function cancelInvitation(
  { customerId, userId, invitationId },
  { now = new Date(), db = getDb() } = {},
) {
  return db.transaction(async (tx) => {
    await lockCustomer(tx, customerId);
    await requireOwnerIn(tx, customerId, userId);
    const inv = await lockOpenInvitation(tx, customerId, invitationId);
    await tx
      .update(customerInvitations)
      .set({ cancelledAt: now })
      .where(eq(customerInvitations.id, inv.id));
    await audit(tx, {
      customerId,
      userId,
      action: "team.invite_cancelled",
      data: { invitation: inv.id, email: inv.email },
    });
    return { ok: true };
  });
}

/**
 * Owner only: take a member out of the account and sign them out. Their
 * login stays (names in the history keep working); on their next sign-in
 * they start an account of their own (D34).
 */
export async function removeMember({ customerId, userId, memberUserId }, { db = getDb() } = {}) {
  return db.transaction(async (tx) => {
    await lockCustomer(tx, customerId);
    await requireOwnerIn(tx, customerId, userId);
    const [m] = await tx
      .select({ role: customerMembers.role, email: authUsers.email })
      .from(customerMembers)
      .innerJoin(authUsers, eq(authUsers.id, customerMembers.userId))
      .where(
        and(
          eq(customerMembers.customerId, customerId),
          eq(customerMembers.userId, String(memberUserId)),
        ),
      );
    if (!m || m.role !== "member") throw new TeamError("not_found");
    await tx
      .delete(customerMembers)
      .where(
        and(
          eq(customerMembers.customerId, customerId),
          eq(customerMembers.userId, String(memberUserId)),
        ),
      );
    await tx.delete(authSessions).where(eq(authSessions.userId, String(memberUserId)));
    await audit(tx, {
      customerId,
      userId,
      action: "team.member_removed",
      data: { user: memberUserId, email: m.email },
    });
    return { ok: true };
  });
}

/**
 * The invitation behind a link, for the "Zaproszenie" page: its state, the
 * address, who invited, and whether that address already has a login (and
 * in which customer). Null when the token matches nothing.
 */
export async function findInvitation(token, { now = new Date(), db = getDb() } = {}) {
  if (!token || typeof token !== "string" || token.length > 200) return null;
  const [inv] = await db
    .select({
      id: customerInvitations.id,
      customerId: customerInvitations.customerId,
      email: customerInvitations.email,
      expiresAt: customerInvitations.expiresAt,
      acceptedAt: customerInvitations.acceptedAt,
      acceptedBy: customerInvitations.acceptedBy,
      cancelledAt: customerInvitations.cancelledAt,
      inviter: authUsers.name,
    })
    .from(customerInvitations)
    .leftJoin(authUsers, eq(authUsers.id, customerInvitations.invitedBy))
    .where(eq(customerInvitations.tokenHash, hashToken(token)));
  if (!inv) return null;
  const [account] = await db
    .select({ userId: authUsers.id, customerId: customerMembers.customerId })
    .from(authUsers)
    .leftJoin(customerMembers, eq(customerMembers.userId, authUsers.id))
    .where(sql`lower(${authUsers.email}) = ${inv.email.toLowerCase()}`);
  return {
    ...inv,
    state: invitationState(inv, now),
    account: account
      ? {
          userId: account.userId,
          inThisTeam: account.customerId === inv.customerId,
          inOtherTeam: Boolean(account.customerId) && account.customerId !== inv.customerId,
        }
      : null,
  };
}

/**
 * Join the account behind an invitation. The login's e-mail must be the
 * invited address; the link proves the address, so it counts as verified.
 * Throws TeamError: invalid, expired, wrong_email, other_customer, limit.
 * Returns { customerId, already } (already: was a member before).
 */
export async function acceptInvitation({ token, user }, { now = new Date(), db = getDb() } = {}) {
  return db.transaction(async (tx) => {
    const [inv] = await tx
      .select()
      .from(customerInvitations)
      .where(eq(customerInvitations.tokenHash, hashToken(token)))
      .for("update");
    const state = invitationState(inv, now);
    if (state === "accepted" && inv.acceptedBy === user.id) {
      return { customerId: inv.customerId, already: true };
    }
    if (state === "expired") throw new TeamError("expired");
    if (state !== "open") throw new TeamError("invalid");
    if (String(user.email).toLowerCase() !== inv.email.toLowerCase()) {
      throw new TeamError("wrong_email");
    }
    await lockCustomer(tx, inv.customerId);

    const [current] = await tx
      .select({ customerId: customerMembers.customerId })
      .from(customerMembers)
      .where(eq(customerMembers.userId, user.id));
    if (current && current.customerId !== inv.customerId) throw new TeamError("other_customer");
    if (!current) {
      const { maxMembers } = await planLimits(inv.customerId, tx);
      const [{ n }] = await tx
        .select({ n: sql`count(*)::int` })
        .from(customerMembers)
        .where(eq(customerMembers.customerId, inv.customerId));
      if (n >= maxMembers) throw new TeamError("limit");
      await tx.insert(customerMembers).values({
        customerId: inv.customerId,
        userId: user.id,
        role: "member",
        siteIds: inv.siteIds ?? null,
      });
    }
    await tx
      .update(customerInvitations)
      .set({ acceptedAt: now, acceptedBy: user.id })
      .where(eq(customerInvitations.id, inv.id));
    await tx
      .update(authUsers)
      .set({ emailVerified: true })
      .where(and(eq(authUsers.id, user.id), eq(authUsers.emailVerified, false)));
    await tx.insert(auditLog).values({
      actorKind: "user",
      actorUserId: user.id,
      customerId: inv.customerId,
      action: "team.joined",
      data: { invitation: inv.id },
    });
    return { customerId: inv.customerId, already: Boolean(current) };
  });
}

/**
 * Owner only (D139): which sites a member sees. siteIds null = every site,
 * also ones added later; a list = only those.
 */
export async function setMemberSites(
  { customerId, userId, memberUserId, siteIds },
  { db = getDb() } = {},
) {
  return db.transaction(async (tx) => {
    await lockCustomer(tx, customerId);
    await requireOwnerIn(tx, customerId, userId);
    const chosen = await cleanSiteIds(tx, customerId, siteIds);
    const [m] = await tx
      .update(customerMembers)
      .set({ siteIds: chosen })
      .where(
        and(
          eq(customerMembers.customerId, customerId),
          eq(customerMembers.userId, String(memberUserId)),
          eq(customerMembers.role, "member"),
        ),
      )
      .returning({ userId: customerMembers.userId });
    if (!m) throw new TeamError("not_found");
    await audit(tx, {
      customerId,
      userId,
      action: "team.member_sites",
      data: { user: memberUserId, sites: chosen },
    });
    return { ok: true };
  });
}

/**
 * A member with chosen sites who adds a site (connect) sees it (D139). A
 * member with every site, or the owner, is left as is.
 */
export async function grantMemberSite({ customerId, userId, siteId }, { db = getDb() } = {}) {
  await db
    .update(customerMembers)
    .set({ siteIds: sql`array_append(${customerMembers.siteIds}, ${siteId}::uuid)` })
    .where(
      and(
        eq(customerMembers.customerId, customerId),
        eq(customerMembers.userId, userId),
        sql`${customerMembers.siteIds} IS NOT NULL`,
        sql`NOT (${siteId}::uuid = ANY (${customerMembers.siteIds}))`,
      ),
    );
}
