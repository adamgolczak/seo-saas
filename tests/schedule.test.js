// Publish slots (D9), lead time (D33) and time zones.
import { describe, expect, it } from "vitest";
import {
  editable,
  freeSlots,
  isoWeekday,
  scheduleOf,
  slotOnDate,
  spreadTopics,
  upcomingSlots,
  zonedTime,
} from "@/lib/planning/schedule.js";

const site = {
  publishDays: [2, 4],
  publishTime: "09:00:00",
  timezone: "Europe/Warsaw",
  approvalMode: "auto_after_days",
  autoAfterDays: 3,
};

describe("zonedTime", () => {
  it("converts Warsaw wall-clock time in winter and summer", () => {
    expect(zonedTime("2027-01-12", "09:00", "Europe/Warsaw").toISOString()).toBe(
      "2027-01-12T08:00:00.000Z",
    );
    expect(zonedTime("2027-07-13", "09:00", "Europe/Warsaw").toISOString()).toBe(
      "2027-07-13T07:00:00.000Z",
    );
  });
  it("handles the DST change days", () => {
    expect(zonedTime("2027-03-28", "09:00", "Europe/Warsaw").toISOString()).toBe(
      "2027-03-28T07:00:00.000Z",
    );
    expect(zonedTime("2027-10-31", "09:00", "Europe/Warsaw").toISOString()).toBe(
      "2027-10-31T08:00:00.000Z",
    );
  });
});

describe("slots", () => {
  it("weekday numbering is ISO (Monday 1)", () => {
    expect(isoWeekday("2027-01-11")).toBe(1);
    expect(isoWeekday("2027-01-17")).toBe(7);
  });

  it("skips slots whose writing would have to start in the past (D33)", () => {
    // Monday 2027-01-11 12:00 Warsaw: writing starts a week ahead (D136), so
    // Tue 12th and Thu 14th (starts on the 5th and 7th) are too late.
    const now = new Date("2027-01-11T11:00:00Z");
    const slots = upcomingSlots(scheduleOf(site), { now, count: 3 });
    expect(slots.map((s) => s.publishAt.toISOString())).toEqual([
      "2027-01-19T08:00:00.000Z",
      "2027-01-21T08:00:00.000Z",
      "2027-01-26T08:00:00.000Z",
    ]);
    expect(slots[0].writeStartAt.toISOString()).toBe("2027-01-12T08:00:00.000Z");
  });

  it("manual-approval sites use the 3-day window; auto sites their own", () => {
    const one = scheduleOf({ ...site, autoAfterDays: 1 });
    const manual = scheduleOf({ ...site, autoAfterDays: 1, approvalMode: "always_manual" });
    const preset = scheduleOf({ ...site, autoAfterDays: 7, presetForceManualApproval: true });
    expect(one.windowDays).toBe(1);
    expect(manual.windowDays).toBe(3);
    // D140: the approval preset is only a default; the setting decides.
    expect(preset.windowDays).toBe(7);
  });

  it("free slots leave out taken ones and stop at the horizon", () => {
    const now = new Date("2027-01-11T11:00:00Z");
    const s = scheduleOf(site);
    const all = freeSlots(s, new Set(), { now, horizonDays: 35 });
    const taken = new Set([all[0].publishAt.getTime()]);
    const free = freeSlots(s, taken, { now, horizonDays: 35 });
    expect(free).toHaveLength(all.length - 1);
    expect(all.every((x) => x.publishAt <= new Date(now.getTime() + 35 * 86_400_000))).toBe(true);
  });

  it("customer dates: any day at the site's hour, if writing can still start", () => {
    const now = new Date("2027-01-11T11:00:00Z");
    expect(slotOnDate(scheduleOf(site), "2027-01-13", { now })).toBeNull();
    expect(slotOnDate(scheduleOf(site), "2027-01-20", { now }).publishAt.toISOString()).toBe(
      "2027-01-20T08:00:00.000Z",
    );
    expect(slotOnDate(scheduleOf(site), "20-01-2027", { now })).toBeNull();
  });

  it("items are editable until writing starts (D24)", () => {
    const now = new Date("2027-01-11T11:00:00Z");
    expect(
      editable({ status: "scheduled", writeStartAt: new Date("2027-01-12T11:00:00Z") }, now),
    ).toBe(true);
    expect(
      editable({ status: "scheduled", writeStartAt: new Date("2027-01-11T11:30:00Z") }, now),
    ).toBe(false);
    expect(
      editable({ status: "handed_off", writeStartAt: new Date("2027-02-01T00:00:00Z") }, now),
    ).toBe(false);
    expect(editable({ status: "reserve", writeStartAt: null }, now)).toBe(true);
  });
});

describe("spreadTopics (D61)", () => {
  const free = (n) => Array.from({ length: n }, (_, i) => ({ at: i, fixed: false }));
  const order = (slots, placed) =>
    slots.map((s) => [...placed].find(([, at]) => at === s.at)?.[0] ?? (s.fixed ? "#" : "-"));

  it("one seed's topics: at most 2 dated, never on neighbouring slots", () => {
    const slots = free(6);
    const placed = spreadTopics(
      slots,
      ["a1", "a2", "a3", "a4"].map((id) => ({ id, group: "A", at: null })),
      { maxPerGroup: 2 },
    );
    expect(order(slots, placed)).toEqual(["a1", "-", "a2", "-", "-", "-"]);
  });

  it("interleaves seeds and keeps the planner's order where it can", () => {
    const slots = free(5);
    const placed = spreadTopics(
      slots,
      [
        ...["a1", "a2", "a3"].map((id) => ({ id, group: "A", at: null })),
        ...["b1", "b2"].map((id) => ({ id, group: "B", at: null })),
        { id: "own", group: null, at: null },
      ],
      { maxPerGroup: 2 },
    );
    expect(order(slots, placed)).toEqual(["a1", "b1", "a2", "b2", "own"]);
  });

  it("a dated topic keeps its slot when the rules allow; offenders are displaced", () => {
    const slots = free(5);
    const placed = spreadTopics(
      slots,
      [
        { id: "a1", group: "A", at: 0 },
        { id: "a2", group: "A", at: 1 },
        { id: "a3", group: "A", at: 2 },
        { id: "b1", group: "B", at: 4 },
        { id: "c1", group: "C", at: null },
      ],
      { maxPerGroup: 2 },
    );
    expect(order(slots, placed)).toEqual(["a1", "c1", "a3", "-", "b1"]);
    expect(placed.has("a2")).toBe(false);
  });

  it("fixed items count for the rules; customer items (no group) don't", () => {
    const slots = [
      { at: 0, fixed: true, group: "A" },
      { at: 1, fixed: false },
      { at: 2, fixed: true, group: null },
      { at: 3, fixed: false },
      { at: 4, fixed: false },
    ];
    const placed = spreadTopics(
      slots,
      ["a1", "a2"].map((id) => ({ id, group: "A", at: null })),
      { maxPerGroup: 2 },
    );
    expect(order(slots, placed)).toEqual(["#", "-", "#", "a1", "-"]);
  });

  it("never fills slots after fillUntil", () => {
    const slots = free(3);
    const placed = spreadTopics(
      slots,
      [
        { id: "x", group: null, at: null },
        { id: "y", group: null, at: null },
      ],
      {
        maxPerGroup: 2,
        fillUntil: 0,
      },
    );
    expect([...placed]).toEqual([["x", 0]]);
  });
});
