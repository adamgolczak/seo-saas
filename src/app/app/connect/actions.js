"use server";
import { redirect } from "next/navigation";
import { requireCustomer } from "@/lib/session.js";
import { createConnectCode, parseConnectRequest, returnTo } from "@/lib/plugin/connect.js";
import { createSite, findCustomerSiteByUrl } from "@/lib/sites.js";
import { logger } from "@/lib/logger.js";

const log = logger.child({ mod: "connect" });

/** The customer confirms: find or add the site, issue a code, go back to WordPress. */
export async function confirmConnectAction(_prev, formData) {
  const req = parseConnectRequest(formData);
  if (!req.ok) return { ok: false, error: req.error };
  if (formData.get("intent") === "cancel") {
    redirect(returnTo(req.returnUrl, { state: req.state, error: "cancelled" }));
  }
  const { user, customerId, access } = await requireCustomer();
  if (!access?.hasAccess) return { ok: false, error: "noAccess" };
  let site = await findCustomerSiteByUrl(customerId, req.siteUrl);
  if (!site) {
    try {
      site = await createSite({ customerId, url: req.siteUrl, userId: user.id });
    } catch (err) {
      if (err.code === "site_limit") return { ok: false, error: "siteLimit" };
      throw err;
    }
  }
  const code = await createConnectCode({
    customerId,
    siteId: site.id,
    userId: user.id,
    siteUrl: req.siteUrl,
    codeChallenge: req.challenge,
  });
  log.info("connect code issued", { customerId, siteId: site.id });
  redirect(returnTo(req.returnUrl, { state: req.state, code }));
}
