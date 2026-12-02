// "Rozłącz" in WordPress: revoke this site's credential.
import { disconnectSite } from "@/lib/sites.js";
import { signedRoute } from "@/lib/plugin/route.js";

export const POST = signedRoute("disconnect", async (ctx) => {
  await disconnectSite({ siteId: ctx.siteId, actorKind: "system", reason: "plugin" });
  return { json: { ok: true } };
});
