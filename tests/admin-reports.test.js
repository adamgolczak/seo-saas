// Pure parts of the /admin reports: rolling-window caps (D58), churn
// signals and month handling for the cost view.
import { describe, expect, it } from "vitest";
import { capState } from "@/lib/admin/limits.js";
import { churnSignals } from "@/lib/admin/churn.js";
import { parseMonth, shiftMonth } from "@/lib/admin/costs.js";

const now = new Date("2026-12-07T12:00:00Z");
const ago = (h) => new Date(now.getTime() - h * 3600_000);
const DAY = 86400_000;

describe("capState", () => {
  it("counts only items inside the window", () => {
    expect(capState([ago(1), ago(30)], 2, DAY, { now })).toEqual({
      used: 1,
      cap: 2,
      full: false,
      freesAt: null,
    });
  });

  it("when full, frees up when the oldest item that keeps it full leaves the window", () => {
    const s = capState([ago(2), ago(10), ago(5)], 2, DAY, { now });
    expect(s.used).toBe(3);
    expect(s.full).toBe(true);
    // 3 used, cap 2: two must leave, so the second oldest (5 h ago) decides.
    expect(s.freesAt).toEqual(new Date(ago(5).getTime() + DAY));
  });

  it("ignores items before the admin reset", () => {
    const s = capState([ago(1), ago(3)], 2, DAY, { now, since: ago(2) });
    expect(s).toMatchObject({ used: 1, full: false });
  });
});

describe("churnSignals", () => {
  const base = {
    created_at: ago(24 * 60),
    has_access: true,
    past_due: false,
    cancel_at_period_end: false,
    has_subscription: false,
    complimentary_until: null,
    last_seen_at: ago(1),
    sites: 1,
    sites_with_profile: 1,
    sites_offline: 0,
    review_waiting: 0,
    skipped_30d: 0,
    revisions_used: 0,
    revisions_allowed: 8,
  };

  it("a healthy customer has none", () => {
    expect(churnSignals(base, now)).toEqual([]);
  });

  it("flags inactivity, also without any session left", () => {
    expect(churnSignals({ ...base, last_seen_at: ago(24 * 20) }, now)).toEqual([
      { code: "inactive", days: 20 },
    ]);
    expect(churnSignals({ ...base, last_seen_at: null }, now)).toEqual([
      { code: "inactive", days: null },
    ]);
  });

  it("gives a new account 3 days before onboarding signals", () => {
    const fresh = { ...base, created_at: ago(24), sites: 0, sites_with_profile: 0 };
    expect(churnSignals(fresh, now)).toEqual([]);
    expect(churnSignals({ ...fresh, created_at: ago(24 * 4) }, now)).toEqual([{ code: "noSite" }]);
    expect(churnSignals({ ...base, sites_with_profile: 0 }, now)).toEqual([{ code: "noProfile" }]);
  });

  it("warns when complimentary access ends soon without a subscription", () => {
    const r = { ...base, complimentary_until: new Date(now.getTime() + 3 * DAY) };
    expect(churnSignals(r, now)).toEqual([{ code: "complimentaryEnding", days: 3 }]);
    expect(churnSignals({ ...r, has_subscription: true }, now)).toEqual([]);
  });

  it("lists billing, site and content signals", () => {
    const r = {
      ...base,
      cancel_at_period_end: true,
      past_due: true,
      sites_offline: 1,
      review_waiting: 2,
      skipped_30d: 4,
      revisions_used: 6,
    };
    expect(churnSignals(r, now).map((s) => s.code)).toEqual([
      "cancelling",
      "pastDue",
      "siteOffline",
      "reviewWaiting",
      "manySkipped",
      "manyRevisions",
    ]);
  });
});

describe("cost months", () => {
  it("accepts YYYY-MM and falls back to the current Warsaw month", () => {
    expect(parseMonth("2026-11", now)).toBe("2026-11");
    expect(parseMonth("2026-13", now)).toBe("2026-12");
    expect(parseMonth(undefined, new Date("2026-11-30T23:30:00Z"))).toBe("2026-12");
  });
  it("shifts across years", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  });
});
