// Step 3 of the connect flow: the plugin exchanges the one-time code (with
// its PKCE verifier) for the site ID and secret. Not signed: no secret yet.
import { ConnectError, exchangeConnectCode } from "@/lib/plugin/connect.js";
import { parsePluginEnv } from "@/lib/plugin/checkin.js";
import { logger } from "@/lib/logger.js";

const log = logger.child({ route: "plugin/connect" });
const noStore = { "cache-control": "no-store" };

export async function POST(request) {
  let body;
  try {
    const text = await request.text();
    if (text.length > 64 * 1024) return Response.json({ error: "too_large" }, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return Response.json({ error: "bad_json" }, { status: 400, headers: noStore });
  }
  const env = parsePluginEnv(body?.env);
  if (!env) return Response.json({ error: "bad_env" }, { status: 400, headers: noStore });
  try {
    const r = await exchangeConnectCode({
      code: body.code,
      verifier: body.verifier,
      installId: body.install_id,
      env,
    });
    log.info("site connected", { siteId: r.siteId, keyVersion: r.keyVersion, retried: r.retried });
    return Response.json(
      { site_id: r.siteId, secret: r.secret, key_version: r.keyVersion },
      { headers: noStore },
    );
  } catch (err) {
    if (err instanceof ConnectError) {
      log.info("connect refused", { error: err.code });
      return Response.json({ error: err.code }, { status: err.status, headers: noStore });
    }
    log.error("connect failed", { err: err.message });
    return Response.json({ error: "server_error" }, { status: 500, headers: noStore });
  }
}
