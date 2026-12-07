// Waiting and progress (docs/ux-plan.md section 4): which named step a run
// is on, and when it counts as "taking longer than usual". Pure functions;
// the pages translate the step keys (`Progress.*` in messages/pl.json).

/** No progress for this long: the step line says "Trwa to dłużej niż zwykle". */
export const SLOW_AFTER_MS = 5 * 60_000;

/** No progress for this long and no live job: the maintenance sweep steps in. */
export const STUCK_AFTER_MS = 15 * 60_000;

/** True when `since` (last progress) is more than SLOW_AFTER_MS ago. */
export function isSlow(since, now = Date.now()) {
  return Boolean(since) && now - new Date(since).getTime() > SLOW_AFTER_MS;
}

/**
 * Brief run → steps "Czytamy stronę → Piszemy profil → Gotowe". A field run
 * reuses the last crawl, so it starts at "Piszemy profil".
 */
export function briefProgress(run) {
  const field = run.request?.startsWith("field:");
  const steps = field ? ["write", "done"] : ["read", "write", "done"];
  let current = 0;
  if (!field && (run.status === "running" || (run.status === "queued" && run.crawl))) current = 1;
  return { group: "brief", steps, current, expect: field ? "field" : "brief" };
}

/** Planning runs nobody waits for: no "damy znać" e-mail (D112, notify/slow.js). */
const QUIET_PLAN_REASONS = ["daily", "admin"];

/**
 * Planning → "Wybieramy tematy → Sprawdzamy wyszukiwania → Planujemy".
 * `run` is the active seeds/plan run, or null while only a top-up is queued.
 * `quiet`: a slow run of this kind sends no e-mail, so the slow line must
 * not promise one (a queued top-up has no run, so no notice either).
 */
export function planProgress(run) {
  const steps = ["choose", "search", "plan"];
  let current = 0;
  if (run?.mode === "plan" && run.status === "fetching_data") current = 1;
  if (run?.mode === "plan" && run.status === "planning") current = 2;
  const quiet = !run || QUIET_PLAN_REASONS.includes(run.reason ?? "");
  return { group: "plan", steps, current, expect: "plan", quiet };
}

/** Customer's own title (manual run) → "Sprawdzamy frazę → Planujemy". */
export function manualProgress(run) {
  return {
    group: "manual",
    steps: ["check", "plan"],
    current: run.status === "planning" ? 1 : 0,
    expect: "manual",
  };
}

/**
 * Props for <ProgressSteps>: translated labels plus the expected time, or
 * the "taking longer" line once nothing moved for SLOW_AFTER_MS. That line
 * promises an e-mail (D112) unless the run is `quiet`.
 */
export function progressProps(t, progress, since, now = Date.now()) {
  const stuck = isSlow(since, now);
  return {
    steps: progress.steps.map((s) => t(`${progress.group}.${s}`)),
    current: progress.current,
    stuck,
    note: stuck ? t(progress.quiet ? "slowQuiet" : "slow") : t(`expect.${progress.expect}`),
  };
}

/**
 * Topics from the customer's material (D78) → "Czytamy materiał →
 * Sprawdzamy wyszukiwania". The planner's topics are stored before the
 * phrase lookups start.
 */
export function materialProgress(material) {
  const read = Array.isArray(material?.suggestions) && material.suggestions.length > 0;
  return {
    group: "material",
    steps: ["read", "search"],
    current: read ? 1 : 0,
    expect: "material",
  };
}
