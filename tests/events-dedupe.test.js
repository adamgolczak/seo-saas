// Dziennik pracy: the same event again within an hour shows once (F31).
import { describe, expect, it } from "vitest";
import { dedupeEvents } from "@/lib/events.js";

const ev = (id, at, code = "ga_connected", params = { property: "firma.pl" }) => ({
  id,
  at: new Date(at),
  code,
  params,
  articleId: null,
  calendarItemId: null,
});

describe("dedupeEvents", () => {
  it("keeps the newest of identical events within an hour", () => {
    const out = dedupeEvents([
      ev("c", "2026-12-10T12:04:00Z"),
      ev("b", "2026-12-10T12:02:00Z"),
      ev("a", "2026-12-10T12:00:00Z"),
    ]);
    expect(out.map((e) => e.id)).toEqual(["c"]);
  });

  it("keeps events that differ or are more than an hour apart", () => {
    const out = dedupeEvents([
      ev("d", "2026-12-10T14:00:00Z"),
      ev("c", "2026-12-10T12:30:00Z", "ga_connected", { property: "inna.pl" }),
      ev("b", "2026-12-10T12:20:00Z", "google_connected"),
      ev("a", "2026-12-10T12:00:00Z"),
    ]);
    expect(out.map((e) => e.id)).toEqual(["d", "c", "b", "a"]);
  });
});
