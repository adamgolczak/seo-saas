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

// ---------------------------------------------------------------------------
// Standard queue (rank tracking, D165). Checked against docs.dataforseo.com
// (serp/google/organic task_post, tasks_ready, task_get/advanced) on
// 2026-12-09: task_post takes up to 100 tasks, answers each with an `id`
// and status 20100 "Task Created", and charges at posting (`cost` in the
// answer). tasks_ready (GET, free) lists finished tasks once, for 3 days;
// task_get/advanced/$id (GET, free) serves a result for 30 days.

async function dfsSend(method, path, body, meta, { fetchImpl = fetch, db, timeoutMs } = {}) {
  const { dataforseo } = getConfig();
  if (!dataforseo.login || !dataforseo.password) {
    throw new DataForSeoError("DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD are not set", {
      code: "no_credentials",
      permanent: true,
    });
  }
  const auth = Buffer.from(`${dataforseo.login}:${dataforseo.password}`).toString("base64");
  return withApiCall(
    { provider: "dataforseo", operation: path.replace(/\/[0-9a-f-]{36}$/i, "/$id"), ...meta },
    async () => {
      const res = await fetchImpl(`${dataforseo.baseUrl}/v3/${path}`, {
        method,
        headers: {
          authorization: `Basic ${auth}`,
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs ?? 60_000),
      });
      let json;
      try {
        json = await res.json();
      } catch {
        throw new DataForSeoError(`HTTP ${res.status}, not JSON`, {
          httpStatus: res.status,
          permanent: res.status >= 400 && res.status < 500 && res.status !== 429,
        });
      }
      if (json?.status_code !== 20000) {
        const code = json?.status_code;
        throw new DataForSeoError(`DataForSEO ${code}: ${json?.status_message ?? res.status}`, {
          code,
          permanent: PERMANENT.has(code),
          httpStatus: res.status,
        });
      }
      // task_get answers repeat the task's posting cost in `cost`, but
      // fetching is free (charged once, at task_post; seen 2026-12-09:
      // 8 × $0.0018 echoed after an $0.0144 post). GET calls log $0 and keep
      // the echoed figure in usage_raw only.
      const cost = Number(json.cost ?? 0);
      return {
        result: json.tasks ?? [],
        providerReportedCost: method === "GET" ? 0 : cost,
        httpStatus: res.status,
        usageRaw: {
          cost,
          charged: method !== "GET",
          status_code: json.status_code,
          tasks_count: json.tasks_count ?? null,
        },
      };
    },
    db,
  );
}

/**
 * POST tasks to a Standard-queue endpoint (`…/task_post`). Returns the
 * answer's `tasks` (each with `id`, `status_code`, `data.tag`); tasks with
 * a status other than 20100 were not created and are not charged.
 */
export function dfsTaskPost(path, tasks, meta, opts) {
  if (!tasks.length || tasks.length > 100) throw new Error("task_post takes 1 to 100 tasks");
  return dfsSend("POST", path, tasks, meta, opts);
}

/** GET a free endpoint (`tasks_ready`, `task_get/advanced/$id`); returns `tasks`. */
export function dfsGet(path, meta, opts) {
  return dfsSend("GET", path, null, meta, opts);
}
