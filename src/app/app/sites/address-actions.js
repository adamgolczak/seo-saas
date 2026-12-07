"use server";
// Ustawienia → "Adres strony i WordPressa" (D137, headless WordPress).
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { requireAccess } from "@/lib/session.js";
import { SiteAddressError, getCustomerSite, setPublicUrl } from "@/lib/sites.js";
import { isHeadless } from "@/lib/site-address.js";
import { requestHeadlessCheck } from "@/lib/headless.js";
import { sendJob } from "@/jobs/producer.js";
import { QUEUES } from "@/jobs/queues.js";
import { logger } from "@/lib/logger.js";

async function ownSite(formData) {
  const ctx = await requireAccess();
  const site = await getCustomerSite(ctx.customerId, String(formData.get("siteId")));
  if (!site) redirect("/app/sites");
  return { ...ctx, site };
}

/** Save the public address; a headless site gets its check at once. */
export async function publicUrlAction(_prev, formData) {
  const { user, customerId, site } = await ownSite(formData);
  try {
    const { site: updated, changed } = await setPublicUrl({
      customerId,
      siteId: site.id,
      url: String(formData.get("url") ?? ""),
      userId: user.id,
      onChanged: async (s) => {
        if (isHeadless(s)) {
          await sendJob(QUEUES.SITE_HEADLESS_CHECK, { siteId: s.id }, { singletonKey: s.id });
        }
      },
    });
    refresh();
    return { ok: true, message: changed && isHeadless(updated) ? "saved" : "savedPlain" };
  } catch (err) {
    if (err instanceof SiteAddressError) return { ok: false, error: err.code };
    logger.error("public url change failed", { siteId: site.id, err: err.message });
    return { ok: false, error: "generic" };
  }
}

/** "Sprawdź teraz": check both addresses of a headless site. */
export async function headlessCheckAction(_prev, formData) {
  const { site } = await ownSite(formData);
  const { outcome } = await requestHeadlessCheck(site);
  return { ok: outcome === "queued", outcome, at: Date.now() };
}
