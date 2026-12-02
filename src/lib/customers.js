// Customers, membership and access (SCHEMA.md §2). Access is decided in one
// place, the `customer_access` view; this module only reads it.
import { eq, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { auditLog, customerAccess, customerMembers, customers } from "../db/schema/index.js";

/**
 * The customer a login belongs to (D34: one per login). Creates the
 * customer and owner membership on first use; safe to call concurrently.
 */
export async function ensureCustomerForUser(user, db = getDb()) {
  const existing = await getCustomerIdForUser(user.id, db);
  if (existing) return existing;
  try {
    return await db.transaction(async (tx) => {
      const [c] = await tx
        .insert(customers)
        .values({ name: user.name || user.email })
        .returning({ id: customers.id });
      await tx.insert(customerMembers).values({ customerId: c.id, userId: user.id, role: "owner" });
      return c.id;
    });
  } catch (err) {
    // Lost a race with another request for the same user: use the winner's.
    const winner = await getCustomerIdForUser(user.id, db);
    if (winner) return winner;
    throw err;
  }
}

export async function getCustomerIdForUser(userId, db = getDb()) {
  const [m] = await db
    .select({ customerId: customerMembers.customerId })
    .from(customerMembers)
    .where(eq(customerMembers.userId, userId));
  return m?.customerId ?? null;
}

/** Row from `customer_access` (has_access, reason, plan_code, access_until, past_due). */
export async function getAccess(customerId, db = getDb()) {
  const [row] = await db
    .select()
    .from(customerAccess)
    .where(eq(customerAccess.customerId, customerId));
  return row ?? null;
}

/**
 * Admin "complimentary until <date>" switch (D21). `until = null` turns it
 * off. Recorded in audit_log.
 */
export async function setComplimentary({ customerId, until, note, adminUserId }, db = getDb()) {
  return db.transaction(async (tx) => {
    const [before] = await tx
      .select({
        until: customers.complimentaryUntil,
        note: customers.complimentaryNote,
      })
      .from(customers)
      .where(eq(customers.id, customerId))
      .for("update");
    if (!before) throw new Error("customer not found");
    await tx
      .update(customers)
      .set({
        complimentaryUntil: until,
        complimentaryNote: until ? (note ?? null) : null,
        complimentarySetBy: until ? adminUserId : null,
      })
      .where(eq(customers.id, customerId));
    await tx.insert(auditLog).values({
      actorKind: "admin",
      actorUserId: adminUserId,
      customerId,
      action: "customer.complimentary_set",
      data: {
        before: { until: before.until?.toISOString() ?? null, note: before.note },
        after: { until: until?.toISOString() ?? null, note: until ? (note ?? null) : null },
      },
    });
  });
}

/** Customers with their owner login and access, for the admin list. */
export async function listCustomersForAdmin(db = getDb()) {
  const rows = await db.execute(sql`
    SELECT c.id, c.name, c.created_at, c.complimentary_until, c.complimentary_note,
           u.email AS owner_email, a.has_access, a.reason, a.plan_code, a.access_until, a.past_due
    FROM customers c
    LEFT JOIN customer_members m ON m.customer_id = c.id AND m.role = 'owner'
    LEFT JOIN auth_users u ON u.id = m.user_id
    JOIN customer_access a ON a.customer_id = c.id
    WHERE c.status = 'active'
    ORDER BY c.created_at DESC
  `);
  return rows.rows;
}
