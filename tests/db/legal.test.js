// Terms and privacy policy acceptance (D116): sign-up needs the checkbox,
// acceptances are stored per version.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { authUsers, legalAcceptances } from "@/db/schema/index.js";
import { getAuth } from "@/lib/auth.js";
import { LEGAL_VERSION, hasAcceptedLegal, recordLegalAcceptance } from "@/lib/legal.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";

vi.mock("@/jobs/producer.js", () => ({ sendJob: async () => "job-id" }));

beforeEach(resetDb);
afterAll(closeDb);

const body = (over = {}) => ({
  name: "Tester",
  email: `t${Math.random().toString(36).slice(2)}@example.com`,
  password: "dlugie-haslo-123",
  ...over,
});

describe("sign-up", () => {
  it("is refused without the terms checkbox, and no account is made", async () => {
    const b = body();
    await expect(getAuth().api.signUpEmail({ body: b })).rejects.toMatchObject({
      body: expect.objectContaining({ code: "LEGAL_NOT_ACCEPTED" }),
    });
    const users = await getDb().select().from(authUsers).where(eq(authUsers.email, b.email));
    expect(users).toEqual([]);
  });

  it("stores the acceptance with the current version", async () => {
    const b = body({ acceptLegal: true });
    await getAuth().api.signUpEmail({ body: b });
    const [u] = await getDb().select().from(authUsers).where(eq(authUsers.email, b.email));
    const rows = await getDb()
      .select()
      .from(legalAcceptances)
      .where(eq(legalAcceptances.userId, u.id));
    expect(rows).toEqual([expect.objectContaining({ version: LEGAL_VERSION, source: "signup" })]);
    expect(await hasAcceptedLegal(u.id)).toBe(true);
  });
});

describe("recordLegalAcceptance", () => {
  it("is one row per version; an older version doesn't count", async () => {
    const [u] = await getDb()
      .insert(authUsers)
      .values({ id: "lu1", name: "U", email: "lu1@example.com" })
      .returning();
    await getDb()
      .insert(legalAcceptances)
      .values({ userId: u.id, version: "2000-01-01", source: "signup" });
    expect(await hasAcceptedLegal(u.id)).toBe(false);
    await recordLegalAcceptance({ userId: u.id, source: "prompt", ipAddress: "1.2.3.4" });
    await recordLegalAcceptance({ userId: u.id, source: "prompt" });
    expect(await hasAcceptedLegal(u.id)).toBe(true);
    const rows = await getDb()
      .select()
      .from(legalAcceptances)
      .where(eq(legalAcceptances.userId, u.id));
    expect(rows).toHaveLength(2);
  });
});
