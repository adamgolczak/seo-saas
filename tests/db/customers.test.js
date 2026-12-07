// Customer creation per login (D26, D34) and the complimentary switch (D21).
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { auditLog, authUsers, customerMembers } from "@/db/schema/index.js";
import { ensureCustomerForUser, getAccess, setComplimentary } from "@/lib/customers.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";

beforeEach(resetDb);
afterAll(closeDb);

let n = 0;
async function user(values = {}) {
  n += 1;
  const [u] = await getDb()
    .insert(authUsers)
    .values({ id: `u${n}`, name: `User ${n}`, email: `u${n}@example.com`, ...values })
    .returning();
  return u;
}

describe("ensureCustomerForUser", () => {
  it("creates one customer with the login as owner, and reuses it", async () => {
    const u = await user();
    const a = await ensureCustomerForUser(u);
    const b = await ensureCustomerForUser(u);
    expect(b).toBe(a);
    const members = await getDb()
      .select()
      .from(customerMembers)
      .where(eq(customerMembers.userId, u.id));
    expect(members).toEqual([expect.objectContaining({ customerId: a, role: "owner" })]);
  });

  it("is safe when called concurrently for the same login", async () => {
    const u = await user();
    const ids = await Promise.all([1, 2, 3, 4].map(() => ensureCustomerForUser(u)));
    expect(new Set(ids).size).toBe(1);
  });
});

describe("setComplimentary", () => {
  it("gives access until the date, records who and why, and can be turned off", async () => {
    const admin = await user({ role: "admin" });
    const customerId = await ensureCustomerForUser(await user());
    expect((await getAccess(customerId)).hasAccess).toBe(false);

    const until = new Date(Date.now() + 30 * 24 * 3600 * 1000);
    await setComplimentary({ customerId, until, note: "test church", adminUserId: admin.id });
    expect(await getAccess(customerId)).toMatchObject({
      hasAccess: true,
      reason: "complimentary",
      planCode: "pro", // D122: complimentary = Pro
    });

    await setComplimentary({ customerId, until: null, adminUserId: admin.id });
    expect((await getAccess(customerId)).hasAccess).toBe(false);

    const audit = await getDb().select().from(auditLog).where(eq(auditLog.customerId, customerId));
    expect(audit).toHaveLength(2);
    expect(audit[0]).toMatchObject({ actorKind: "admin", actorUserId: admin.id });
    expect(audit[0].data.after.note).toBe("test church");
  });
});
