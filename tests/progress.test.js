// Waiting pattern (docs/ux-plan.md section 4): named steps per run status
// and the "taking longer than usual" line.
import { describe, expect, it } from "vitest";
import {
  SLOW_AFTER_MS,
  briefProgress,
  isSlow,
  manualProgress,
  planProgress,
  progressProps,
} from "@/lib/progress.js";

describe("briefProgress", () => {
  it("reads the site first, then writes the profile", () => {
    expect(briefProgress({ request: "full", status: "queued" }).current).toBe(0);
    expect(briefProgress({ request: "full", status: "crawling" }).current).toBe(0);
    // Crawl stored, generate job waiting.
    expect(briefProgress({ request: "full", status: "queued", crawl: { pages: [] } }).current).toBe(
      1,
    );
    expect(briefProgress({ request: "full", status: "running" }).current).toBe(1);
    expect(briefProgress({ request: "full", status: "running" }).steps).toEqual([
      "read",
      "write",
      "done",
    ]);
  });

  it("starts a field run at writing (no crawl)", () => {
    const p = briefProgress({ request: "field:company.name", status: "queued" });
    expect(p.steps).toEqual(["write", "done"]);
    expect(p.current).toBe(0);
    expect(p.expect).toBe("field");
  });
});

describe("planProgress", () => {
  it("maps runs to choose → search → plan", () => {
    expect(planProgress(null).current).toBe(0); // only a top-up queued
    expect(planProgress({ mode: "seeds", status: "planning" }).current).toBe(0);
    expect(planProgress({ mode: "plan", status: "queued" }).current).toBe(0);
    expect(planProgress({ mode: "plan", status: "fetching_data" }).current).toBe(1);
    expect(planProgress({ mode: "plan", status: "planning" }).current).toBe(2);
  });

  it("maps own titles to check → plan", () => {
    expect(manualProgress({ status: "fetching_data" }).current).toBe(0);
    expect(manualProgress({ status: "planning" }).current).toBe(1);
  });
});

describe("slow work", () => {
  const now = Date.parse("2026-12-06T12:00:00Z");
  const t = (key) => key;

  it("is slow only after five minutes without progress", () => {
    expect(isSlow(new Date(now - SLOW_AFTER_MS + 1000), now)).toBe(false);
    expect(isSlow(new Date(now - SLOW_AFTER_MS - 1000), now)).toBe(true);
    expect(isSlow(null, now)).toBe(false);
  });

  it("swaps the expected time for the taking-longer line", () => {
    const run = { request: "full", status: "running" };
    expect(progressProps(t, briefProgress(run), new Date(now - 60_000), now)).toEqual({
      steps: ["brief.read", "brief.write", "brief.done"],
      current: 1,
      stuck: false,
      note: "expect.brief",
    });
    const late = progressProps(t, briefProgress(run), new Date(now - 6 * 60_000), now);
    expect(late.stuck).toBe(true);
    expect(late.note).toBe("slow");
  });

  it("promises no e-mail for planning nobody waits for (D112)", () => {
    const since = new Date(now - 6 * 60_000);
    const note = (run) => progressProps(t, planProgress(run), since, now).note;
    expect(note({ mode: "plan", status: "planning", reason: "onboarding" })).toBe("slow");
    expect(note({ mode: "plan", status: "planning", reason: null })).toBe("slow");
    expect(note({ mode: "plan", status: "planning", reason: "daily" })).toBe("slowQuiet");
    expect(note({ mode: "seeds", status: "planning", reason: "admin" })).toBe("slowQuiet");
    expect(note(null)).toBe("slowQuiet"); // only a top-up job queued, no run yet
  });
});
