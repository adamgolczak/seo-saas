"use server";
// Połączenia → Google (D170, D171): pick another property, check the
// verification tag again, disconnect. Connecting itself goes through
// /api/google/connect (a redirect to Google).
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { requireAccess, requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { chooseProperty, disconnect, retryVerification } from "@/lib/google/connection.js";

async function ownSite(formData, { paid = true } = {}) {
  const ctx = paid ? await requireAccess() : await requireCustomer();
  const site = await getCustomerSite(ctx.scope, String(formData.get("siteId")));
  if (!site) redirect("/app/sites");
  return { ...ctx, site };
}

export async function chooseGooglePropertyAction(_prev, formData) {
  const { site } = await ownSite(formData);
  const ok = await chooseProperty(site.id, String(formData.get("property") ?? ""));
  refresh();
  return ok ? { ok: true, message: "propertySaved" } : { ok: false, error: "generic" };
}

export async function retryGoogleVerificationAction(_prev, formData) {
  const { site } = await ownSite(formData);
  const ok = await retryVerification(site.id);
  refresh();
  return ok ? { ok: true, message: "checking" } : { ok: false, error: "generic" };
}

/** Disconnecting is allowed without access too: it only removes data. */
export async function disconnectGoogleAction(_prev, formData) {
  const { site } = await ownSite(formData, { paid: false });
  await disconnect(site.id);
  refresh();
  return { ok: true, message: "disconnected" };
}
