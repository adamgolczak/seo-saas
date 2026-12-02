import { describe, expect, it } from "vitest";
import { endOfDayWarsaw } from "@/lib/dates.js";

describe("endOfDayWarsaw", () => {
  it("handles winter time (UTC+1)", () => {
    expect(endOfDayWarsaw("2027-01-15").toISOString()).toBe("2027-01-15T22:59:59.000Z");
  });
  it("handles summer time (UTC+2)", () => {
    expect(endOfDayWarsaw("2027-07-15").toISOString()).toBe("2027-07-15T21:59:59.000Z");
  });
  it("rejects bad input", () => {
    expect(endOfDayWarsaw("15.07.2027")).toBeNull();
    expect(endOfDayWarsaw("")).toBeNull();
  });
});
