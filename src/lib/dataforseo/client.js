// DataForSEO API v3 client. Every call goes through withApiCall() (logged
// before it is made, R17) and is priced from the `cost` DataForSEO reports
// in its answer, so the ledger matches their console.
//
// Request and response shapes checked against docs.dataforseo.com/v3 on
// 2026-12-04: HTTP Basic auth, body = array with one task for Live calls,
// envelope `status_code` 20000 = ok, per task `status_code`, `cost`, `result`.
import { getConfig } from "../config.js";
import { withApiCall } from "../costs.js";

// Codes that fail the same way on every retry (docs appendix "Errors").
const PERMANENT = new Set([
  40100, 40104, 40200, 40201, 40203, 40207, 40210, 40006, 40400, 40402, 40501, 40502, 40503, 40505,
  40506, 50100,
]);
// "No search results": not an error for us, just nothing found.
const EMPTY = new Set([40102]);

export class DataForSeoError extends Error {
  constructor(message, { code, permanent = false, httpStatus = null } = {}) {
    super(message);
    this.code = code;
    this.permanent = permanent;
    this.status = httpStatus;
  }
}

const TIMEOUT_MS = 130_000; // Live tasks time out at 120 s on their side (50401)

/**
 * POST one Live task. `meta` is the `api_calls` attribution (purpose,
 * customerId, siteId, planRunId, pgbossJobId). Returns the task's `result`
 * array ([] for "no results"). `fetchImpl` is for tests; `timeoutMs` for
 * slow options (resolve_goto_urls).
 */
export async function dfsLive(
  path,
  task,
  meta,
  { fetchImpl = fetch, db, timeoutMs = TIMEOUT_MS } = {},
) {
  const { dataforseo } = getConfig();
  if (!dataforseo.login || !dataforseo.password) {
    throw new DataForSeoError("DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD are not set", {
      code: "no_credentials",
      permanent: true,
    });
  }
  const auth = Buffer.from(`${dataforseo.login}:${dataforseo.password}`).toString("base64");
  return withApiCall(
    { provider: "dataforseo", operation: path, ...meta },
    async () => {
      const res = await fetchImpl(`${dataforseo.baseUrl}/v3/${path}`, {
        method: "POST",
        headers: { authorization: `Basic ${auth}`, "content-type": "application/json" },
        body: JSON.stringify([task]),
        signal: AbortSignal.timeout(timeoutMs),
      });
      let body;
      try {
        body = await res.json();
      } catch {
        throw new DataForSeoError(`HTTP ${res.status}, not JSON`, {
          httpStatus: res.status,
          permanent: res.status >= 400 && res.status < 500 && res.status !== 429,
        });
      }
      const t = body?.tasks?.[0];
      const code = t?.status_code ?? body?.status_code;
      const cost = Number(t?.cost ?? body?.cost ?? 0);
      if (code === 20000 || EMPTY.has(code)) {
        return {
          result: EMPTY.has(code) ? [] : (t.result ?? []),
          providerReportedCost: cost,
          providerRequestId: t?.id ?? null,
          httpStatus: res.status,
          usageRaw: { cost, status_code: code, result_count: t?.result_count ?? null },
        };
      }
      const msg = t?.status_message ?? body?.status_message ?? `HTTP ${res.status}`;
      const err = new DataForSeoError(`DataForSEO ${code}: ${msg}`, {
        code,
        permanent: PERMANENT.has(code),
        httpStatus: res.status,
      });
      throw err;
    },
    db,
  );
}
