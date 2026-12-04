// One page of the site sync (users, terms, posts).
import { applySyncPage } from "@/lib/plugin/sync.js";
import { maybeStartOnboarding } from "@/lib/brief/runs.js";
import { logger } from "@/lib/logger.js";
import { signedRoute } from "@/lib/plugin/route.js";

export const POST = signedRoute("sync", async (ctx, body) => {
  const r = await applySyncPage(ctx.siteId, body);
  if (!r.ok) return { status: 400, json: { error: r.error } };
  // Posts are the last part of a full sync: onboarding can start (D45).
  if (r.part === "posts" && body?.last) {
    await maybeStartOnboarding(ctx.siteId).catch((err) =>
      logger.error("onboarding start failed", { siteId: ctx.siteId, err: err.message }),
    );
  }
  return { json: r };
});
