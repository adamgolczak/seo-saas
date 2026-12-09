"use server";
import { refresh } from "next/cache";
import { requireAdmin } from "@/lib/session.js";
import { setComplimentary } from "@/lib/customers.js";
import { endOfDayWarsaw } from "@/lib/dates.js";
import { archiveSite } from "@/lib/sites.js";
import { resetPlanLimits } from "@/lib/limits.js";
import { restartPlanning } from "@/lib/planning/restart.js";
import { resolveIncident } from "@/lib/incidents.js";
import { setSetting } from "@/lib/app-settings.js";

/** D21: admin "complimentary until <date>" switch. Date is end of that day, Warsaw time. */
export async function setComplimentaryAction(_prev, formData) {
  const admin = await requireAdmin();
  const customerId = String(formData.get("customerId"));
  const clear = formData.get("intent") === "clear";
  let until = null;
  if (!clear) {
    until = endOfDayWarsaw(String(formData.get("until") ?? ""));
    if (!until || until <= new Date()) return { ok: false, error: "invalidDate", customerId };
  }
  const note =
    String(formData.get("note") ?? "")
      .trim()
      .slice(0, 500) || null;
  await setComplimentary({ customerId, until, note, adminUserId: admin.id });
  refresh();
  return { ok: true, customerId };
}

/**
 * D43: archive a site so its URL can be connected by another account. Adam
 * first checks who really owns the WordPress. Revokes the key, keeps data.
 */
export async function archiveSiteAction(_prev, formData) {
  const admin = await requireAdmin();
  const siteId = String(formData.get("siteId") ?? "");
  if (!/^[0-9a-f-]{36}$/.test(siteId)) return { ok: false, error: "archiveFailed", siteId };
  const reason =
    String(formData.get("reason") ?? "")
      .trim()
      .slice(0, 500) || null;
  const site = await archiveSite({ siteId, adminUserId: admin.id, reason });
  if (!site) return { ok: false, error: "archiveFailed", siteId };
  refresh();
  return { ok: true, siteId };
}

/** D58: "Resetuj limit" for one site's planning caps. Reason required, logged. */
export async function resetLimitAction(_prev, formData) {
  const admin = await requireAdmin();
  const siteId = String(formData.get("siteId") ?? "");
  if (!/^[0-9a-f-]{36}$/.test(siteId)) return { ok: false, error: "resetFailed", siteId };
  const reason = String(formData.get("reason") ?? "");
  if (!reason.trim()) return { ok: false, error: "resetReasonRequired", siteId };
  const row = await resetPlanLimits({ siteId, adminUserId: admin.id, reason });
  if (!row) return { ok: false, error: "resetFailed", siteId };
  refresh();
  return { ok: true, siteId };
}

/** "Zacznij planowanie od nowa" for one site. Reason required, logged. */
export async function restartPlanningAction(_prev, formData) {
  const admin = await requireAdmin();
  const siteId = String(formData.get("siteId") ?? "");
  if (!/^[0-9a-f-]{36}$/.test(siteId)) return { ok: false, error: "restartFailed", siteId };
  const reason = String(formData.get("reason") ?? "");
  if (!reason.trim()) return { ok: false, error: "resetReasonRequired", siteId };
  const res = await restartPlanning({ siteId, adminUserId: admin.id, reason });
  if (!res) return { ok: false, error: "restartFailed", siteId };
  refresh();
  return { ok: true, siteId, counts: { topics: res.counts.topics, keywords: res.counts.keywords } };
}

/** "Zamknij" on an open incident (M7 minimum). Logged; it reopens if the problem repeats. */
export async function resolveIncidentAction(_prev, formData) {
  const admin = await requireAdmin();
  const id = String(formData.get("incidentId") ?? "");
  if (!/^[0-9a-f-]{36}$/.test(id)) return { ok: false, error: "incidentResolveFailed" };
  const ok = await resolveIncident({ id, adminUserId: admin.id });
  if (!ok) return { ok: false, error: "incidentResolveFailed" };
  refresh();
  return { ok: true };
}

/**
 * D165: switch rank tracking (DataForSEO snapshots and weekly checks) on or
 * off for every site. Off stops new measurements; posted checks still come in.
 */
export async function setRankTrackingAction(_prev, formData) {
  const admin = await requireAdmin();
  const on = formData.get("enabled") === "1";
  await setSetting("rank_tracking", on, admin.id);
  refresh();
  return { ok: true, on };
}
