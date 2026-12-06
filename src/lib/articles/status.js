// Article status → what the customer sees (docs/ux-plan.md 3.2). Pure.

export const TABS = ["review", "preparing", "scheduled", "published"];

const TAB_OF = {
  researching: "preparing",
  writing: "preparing",
  needs_review: "preparing",
  revising: "preparing",
  failed: "preparing",
  rejected_duplicate: "preparing",
  in_review: "review",
  approved: "scheduled",
  publishing: "scheduled",
  published: "published",
  unpublished: "published",
};

export const tabOf = (status) => TAB_OF[status] ?? "preparing";

/** Statuses whose article is still being worked on (the list polls). */
export const WORKING = ["researching", "writing", "needs_review", "revising", "publishing"];

/** Steps shown while an article is being prepared; `current` is the index. */
export const PREP_STEPS = ["research", "write", "check", "ready"];

/**
 * Where an article in preparation is: researching → sources, writing with no
 * version yet → writing, a version being checked (gates, image) → checks.
 */
export function prepStep(status, hasVersion) {
  if (status === "researching") return 0;
  if (status === "writing") return hasVersion ? 2 : 1;
  if (status === "needs_review") return 2;
  return PREP_STEPS.length;
}

/** The article can be approved now (status and the checks of D74, R7). */
export function approvalBlock({ status, gateStatus, tkCount }) {
  if (status !== "in_review") return "status";
  if (gateStatus !== "passed") return "gate";
  if (tkCount > 0) return "tk";
  return null;
}

/** The least time the customer gets to read a text before it auto-publishes. */
export const REVIEW_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * When an auto-publish article publishes after its text reached the
 * customer (a first draft, a revision, a withdrawn approval): its date,
 * unless that leaves less than REVIEW_GRACE_MS to read it (D94, M5 review
 * #5 and #9). Manual sites never auto-publish.
 */
export function resumeDue({ publishAt, manual }, now = new Date()) {
  if (manual) return null;
  return new Date(Math.max(new Date(publishAt).getTime(), now.getTime() + REVIEW_GRACE_MS));
}
