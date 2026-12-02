// One page of the site sync (users, terms, posts).
import { applySyncPage } from "@/lib/plugin/sync.js";
import { signedRoute } from "@/lib/plugin/route.js";

export const POST = signedRoute("sync", async (ctx, body) => {
  const r = await applySyncPage(ctx.siteId, body);
  if (!r.ok) return { status: 400, json: { error: r.error } };
  return { json: r };
});
