"use server";
import { refresh } from "next/cache";
import { requireAdmin } from "@/lib/session.js";
import { setComplimentary } from "@/lib/customers.js";
import { endOfDayWarsaw } from "@/lib/dates.js";
import { archiveSite } from "@/lib/sites.js";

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
