// "Rozłącz" in WordPress: revoke this site's credential.
import { disconnectSite } from "@/lib/sites.js";
import { noteUrlMismatch } from "@/lib/plugin/checkin.js";
import { signedRoute } from "@/lib/plugin/route.js";
import { homeUrlKey } from "@/lib/plugin/url-key.js";

export const POST = signedRoute("disconnect", async (ctx, body) => {
  // A staging copy carries the live site's secret: its "Rozłącz" must not
  // disconnect the live site (M2 review #2). The plugin then only forgets
  // its own copy of the secret. Plugin 0.1.0 sent no home_url.
  if (body.home_url !== undefined) {
    const key = homeUrlKey(body.home_url);
    if (key !== ctx.site.homeUrlKey) {
      await noteUrlMismatch(ctx.site, key);
      return { status: 409, json: { error: "site_moved" } };
    }
  }
  await disconnectSite({ siteId: ctx.siteId, actorKind: "system", reason: "plugin" });
  return { json: { ok: true } };
});
