// Wrapper for signed plugin endpoints: verify, parse JSON, run, sign the answer.
import { logger } from "../logger.js";
import {
  parseJsonBody,
  signedResponse,
  verifyFailureResponse,
  verifyPluginRequest,
} from "./verify.js";

const log = logger.child({ mod: "plugin-api" });

/** `handler(ctx, body)` returns { status?, json } or { bytes, contentType }. */
export function signedRoute(route, handler) {
  return async function POST(request) {
    const v = await verifyPluginRequest(request, route);
    if (!v.ok) {
      if (v.error !== "bad_signature")
        log.info("plugin request refused", { route, error: v.error });
      return verifyFailureResponse(v);
    }
    const body = parseJsonBody(v);
    if (!body) return signedResponse(v.signer, { status: 400, json: { error: "bad_json" } });
    try {
      const out = await handler(v, body);
      return signedResponse(v.signer, out);
    } catch (err) {
      log.error("plugin request failed", { route, siteId: v.siteId, err: err.message });
      return signedResponse(v.signer, { status: 500, json: { error: "server_error" } });
    }
  };
}
