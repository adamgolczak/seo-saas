import { describe, expect, it } from "vitest";
import { firstWaiting } from "@/lib/waiting.js";
import { badgeCount, NAV_GROUPS } from "@/components/shell/nav.js";
import { vacantDates } from "@/lib/planning/calendar.js";

const w = (over = {}) => {
  const out = { articles: 0, topics: 0, reserveTopics: 0, materials: 0, ...over };
  return { ...out, total: out.articles + out.topics + out.materials };
};

describe("what waits for the customer (J.1, F1)", () => {
  it("nothing waiting: no primary action, no badges", () => {
    expect(firstWaiting(w())).toBeNull();
    expect(firstWaiting(null)).toBeNull();
    expect(badgeCount("articles", w())).toBe(0);
    expect(badgeCount("calendar", undefined)).toBe(0);
  });

  it("articles first, then topics, then materials", () => {
    expect(firstWaiting(w({ articles: 1, topics: 3, materials: 2 }))).toEqual({
      kind: "articles",
      count: 1,
      path: "/articles?tab=review",
    });
    expect(firstWaiting(w({ topics: 3, reserveTopics: 1, materials: 2 }))).toEqual({
      kind: "topics",
      count: 3,
      path: "/calendar",
    });
    expect(firstWaiting(w({ materials: 2 }))).toEqual({
      kind: "materials",
      count: 2,
      path: "/calendar",
    });
  });

  it("topics only in reserve open the reserve tab", () => {
    expect(firstWaiting(w({ topics: 2, reserveTopics: 2 })).path).toBe("/calendar?tab=reserve");
  });

  it("Artykuły counts articles, Kalendarz counts topics and materials", () => {
    const counts = w({ articles: 1, topics: 3, materials: 2 });
    expect(badgeCount("articles", counts)).toBe(1);
    expect(badgeCount("calendar", counts)).toBe(5);
    const badges = NAV_GROUPS.flatMap((g) => g.items)
      .filter((i) => i.badge)
      .map((i) => [i.key, i.badge]);
    expect(badges).toEqual([
      ["articles", "articles"],
      ["calendar", "calendar"],
    ]);
  });
});

describe("empty dates in Kalendarz (J.1, F2)", () => {
  const now = new Date("2030-01-01T00:00:00Z");
  const d10 = new Date("2030-01-10T08:00:00Z");
  const d17 = new Date("2030-01-17T08:00:00Z");
  const failed = (at) => ({
    status: "skipped",
    skipReason: "write_failed",
    scheduledPublishAt: at,
  });

  it("a date two failed articles left empty shows once", () => {
    expect(vacantDates([failed(d10), failed(d10)], now)).toEqual([d10]);
  });

  it("a date another topic holds, a past date or another skip reason isn't empty", () => {
    const items = [
      failed(d10),
      { status: "handed_off", scheduledPublishAt: d10 },
      failed(new Date("2029-12-20T08:00:00Z")),
      { status: "skipped", skipReason: "skipped", scheduledPublishAt: d17 },
    ];
    expect(vacantDates(items, now)).toEqual([]);
  });
});
