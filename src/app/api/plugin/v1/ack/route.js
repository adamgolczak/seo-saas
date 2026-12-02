// The plugin reports the outcome of one command.
import { ackCommand } from "@/lib/plugin/outbox.js";
import { signedRoute } from "@/lib/plugin/route.js";

export const POST = signedRoute("ack", async (ctx, body) => {
  const r = await ackCommand(ctx.siteId, body);
  if (r.error)
    return { status: r.error === "unknown_command" ? 404 : 400, json: { error: r.error } };
  return { json: r };
});
