"use server";
import { redirect } from "next/navigation";
import { requireCustomer } from "@/lib/session.js";
import { createConnectCode, parseConnectRequest, returnTo } from "@/lib/plugin/connect.js";
import { homeUrlKey } from "@/lib/plugin/url-key.js";
import {
  createSite,
  findCustomerSiteByUrl,
  findOtherCustomerSiteByKey,
  getCustomerSite,
  scopeAllows,
} from "@/lib/sites.js";
import { grantMemberSite } from "@/lib/team.js";
import { logger } from "@/lib/logger.js";

const log = logger.child({ mod: "connect" });

/** The customer confirms: find or add the site, issue a code, go back to WordPress. */
export async function confirmConnectAction(_prev, formData) {
  const req = parseConnectRequest(formData);
  if (!req.ok) return { ok: false, error: req.error };
  if (formData.get("intent") === "cancel") {
    redirect(returnTo(req.returnUrl, { state: req.state, error: "cancelled" }));
  }
  const { user, customerId, access, scope } = await requireCustomer();
  if (!access?.hasAccess) return { ok: false, error: "noAccess" };
  // D43: no code (and no new site row) for a URL another customer holds.
  const holder = await findOtherCustomerSiteByKey(homeUrlKey(req.siteUrl), customerId);
  if (holder) {
    log.info("connect refused: url taken", { customerId, heldBySite: holder.id });
    return { ok: false, error: "urlTaken" };
  }
  let site = await findCustomerSiteByUrl(customerId, req.siteUrl);
  // D139: a member with chosen sites can't connect a site they don't see.
  if (site && !scopeAllows(scope, site.id)) return { ok: false, error: "noSiteAccess" };
  // D137: join an existing site whose public address differs (headless).
  const target = String(formData.get("target") ?? "new");
  if (!site && target !== "new") {
    site = await getCustomerSite(scope, target);
    if (!site) return { ok: false, error: "invalid" };
    log.info("connect joins existing site", { customerId, siteId: site.id });
  }
  if (!site) {
    try {
      site = await createSite({ customerId, url: req.siteUrl, userId: user.id });
      // D139: a member with chosen sites sees the site they added.
      if (scope.siteIds != null)
        await grantMemberSite({ customerId, userId: user.id, siteId: site.id });
    } catch (err) {
      if (err.code === "site_limit") return { ok: false, error: "siteLimit" };
      if (err.code === "invalid_url") return { ok: false, error: "invalid" };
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
