// Polar webhook endpoint. Verify, store + queue in one transaction, answer
// 202 fast; the worker applies the event (src/lib/polar-webhooks.js).
import { webhooks } from "@polar-sh/sdk/2026-10";
import { getConfig } from "@/lib/config.js";
import { logger } from "@/lib/logger.js";
import { recordWebhook } from "@/lib/polar-webhooks.js";

const log = logger.child({ route: "webhooks/polar" });

export async function POST(request) {
  const secret = getConfig().polar.webhookSecret;
  if (!secret) {
    log.error("POLAR_WEBHOOK_SECRET is not set");
    return new Response(null, { status: 503 });
  }
  const body = await request.text();
  const headers = {
    "webhook-id": request.headers.get("webhook-id") ?? "",
    "webhook-timestamp": request.headers.get("webhook-timestamp") ?? "",
    "webhook-signature": request.headers.get("webhook-signature") ?? "",
  };
  try {
    await webhooks.validateEvent(body, headers, secret);
  } catch (err) {
    if (err instanceof webhooks.PolarWebhookVerificationError) {
      return new Response(null, { status: 403 });
    }
    // Signed by Polar but a type this API version doesn't know: store it
    // anyway (nothing is lost; the job ignores unknown types).
    if (!(err instanceof webhooks.PolarWebhookUnknownTypeError)) {
      log.warn("invalid Polar webhook payload", { err: err.message });
      return new Response(null, { status: 400 });
    }
  }
  // Store Polar's raw JSON (not the SDK's parsed object) so fields stay as sent.
  const payload = JSON.parse(body);
  const result = await recordWebhook({ webhookId: headers["webhook-id"], payload });
  log.info("polar webhook stored", { type: payload.type, ...result });
  return new Response(null, { status: 202 });
}
