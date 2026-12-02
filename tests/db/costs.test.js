// Cost ledger helper: rows exist before the call, prices come from price_book.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { apiCalls, customers, priceBook } from "@/db/schema/index.js";
import {
  finishApiCall,
  markStaleApiCalls,
  priceApiCall,
  startApiCall,
  withApiCall,
} from "@/lib/costs.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";

beforeEach(resetDb);
afterAll(closeDb);

const row = async (id) => (await getDb().select().from(apiCalls).where(eq(apiCalls.id, id)))[0];

async function customer() {
  const [c] = await getDb().insert(customers).values({ name: "C" }).returning();
  return c;
}

async function prices() {
  await getDb()
    .insert(priceBook)
    .values([
      {
        provider: "anthropic",
        item: "model-x",
        unit: "input_token",
        usdPerUnit: "0.000001",
        validFrom: "2020-01-01",
        sourceUrl: "https://example.com/old",
      },
      {
        provider: "anthropic",
        item: "model-x",
        unit: "input_token",
        usdPerUnit: "0.000003",
        validFrom: "2026-01-01",
        sourceUrl: "https://example.com/new",
      },
      {
        provider: "anthropic",
        item: "model-x",
        unit: "output_token",
        usdPerUnit: "0.000015",
        validFrom: "2026-01-01",
        sourceUrl: "https://example.com/new",
      },
    ]);
}

describe("api_calls helper", () => {
  it("the row is pending while the call runs (logged before the call)", async () => {
    const c = await customer();
    let seen;
    await withApiCall(
      { provider: "pixabay", operation: "search", purpose: "image", customerId: c.id },
      async ({ apiCallId }) => {
        seen = await row(apiCallId);
        return { result: null };
      },
    );
    expect(seen.outcome).toBe("pending");
    expect(seen.costScope).toBe("customer");
  });

  it("prices units with the latest price valid on the call date", async () => {
    await prices();
    const c = await customer();
    let id;
    const result = await withApiCall(
      { provider: "anthropic", operation: "messages", purpose: "write", customerId: c.id },
      async ({ apiCallId }) => {
        id = apiCallId;
        return {
          result: "text",
          units: [
            { item: "model-x", unit: "input_token", quantity: 1000 },
            { item: "model-x", unit: "output_token", quantity: 200 },
          ],
          modelServed: "model-x",
        };
      },
    );
    expect(result).toBe("text");
    const r = await row(id);
    expect(r.outcome).toBe("ok");
    expect(Number(r.costUsd)).toBeCloseTo(1000 * 0.000003 + 200 * 0.000015, 10);
    expect(r.pricedAt).not.toBeNull();
    expect(r.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("leaves cost NULL (unpriced) when a unit has no price, and reprices later", async () => {
    const id = await startApiCall({
      provider: "anthropic",
      operation: "messages",
      purpose: "write",
      costScope: "internal",
    });
    await finishApiCall(id, { units: [{ item: "model-x", unit: "input_token", quantity: 10 }] });
    expect((await row(id)).costUsd).toBeNull();
    await prices();
    await priceApiCall(id);
    expect(Number((await row(id)).costUsd)).toBeCloseTo(0.00003, 10);
  });

  it("free calls with no units cost 0", async () => {
    const id = await startApiCall({ provider: "wordpress", operation: "ping", purpose: "other" });
    await finishApiCall(id, {});
    expect(Number((await row(id)).costUsd)).toBe(0);
  });

  it("records errors and re-throws so the job retries", async () => {
    let id;
    const err = Object.assign(new Error("boom"), { status: 529 });
    await expect(
      withApiCall(
        { provider: "anthropic", operation: "m", purpose: "write" },
        async ({ apiCallId }) => {
          id = apiCallId;
          throw err;
        },
      ),
    ).rejects.toBe(err);
    expect(await row(id)).toMatchObject({ outcome: "error", httpStatus: 529, error: "boom" });
  });

  it("marks pending rows older than an hour as unknown", async () => {
    const id = await startApiCall({ provider: "anthropic", operation: "m", purpose: "write" });
    await getDb().execute(
      sql`UPDATE api_calls SET occurred_at = now() - interval '2 hours' WHERE id = ${id}`,
    );
    const fresh = await startApiCall({ provider: "anthropic", operation: "m", purpose: "write" });
    expect(await markStaleApiCalls()).toBe(1);
    expect((await row(id)).outcome).toBe("unknown");
    expect((await row(fresh)).outcome).toBe("pending");
  });
});
