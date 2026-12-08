"use server";
// Ustawienia → "Hasło do strony" (D139): the site's .htaccess login, owner
// only. Saving retries what failed for lack of it: a profile run that got
// "401" from the homepage, and the headless check.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { SiteAuthError, clearSiteAuth, failedOnPassword, setSiteAuth } from "@/lib/site-auth.js";
import { getLatestRun, startBriefRun } from "@/lib/brief/runs.js";
import { isHeadless } from "@/lib/site-address.js";
import { requestHeadlessCheck } from "@/lib/headless.js";
import { logger } from "@/lib/logger.js";

async function ownSite(formData) {
  const ctx = await requireOwner();
  const site = await getCustomerSite(ctx.scope, String(formData.get("siteId")));
  if (!site) redirect("/app/sites");
  return { ...ctx, site };
}

async function retryAfterChange(site, userId) {
  const run = await getLatestRun(site.id);
  if (failedOnPassword(run)) await startBriefRun({ siteId: site.id, userId });
  if (isHeadless(site)) await requestHeadlessCheck(site);
}

export async function siteAuthAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  const intent = String(formData.get("intent") ?? "save");
  try {
    if (intent === "clear") {
      await clearSiteAuth({ site, userId: user.id });
    } else {
      await setSiteAuth({
        site,
        userId: user.id,
        user: formData.get("user"),
        password: formData.get("password"),
      });
      await retryAfterChange(site, user.id);
    }
  } catch (err) {
    if (err instanceof SiteAuthError) return { ok: false, error: err.code };
    logger.error("site auth change failed", { siteId: site.id, err: err.message });
    return { ok: false, error: "generic" };
  }
  refresh();
  return { ok: true, message: intent === "clear" ? "cleared" : "saved" };
}
