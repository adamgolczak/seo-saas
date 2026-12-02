"use server";
import { refresh } from "next/cache";
import { requireAdmin } from "@/lib/session.js";
import { setComplimentary } from "@/lib/customers.js";
import { endOfDayWarsaw } from "@/lib/dates.js";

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
