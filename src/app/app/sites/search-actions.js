"use server";
// ⌘K search (ux-plan §2, M5 step 6d): one server action over the signed-in
// customer's own site. Reads only; no external call.
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { searchSite } from "@/lib/search.js";
import { MIN_QUERY, normalizeQuery } from "@/lib/search-query.js";
import { logger } from "@/lib/logger.js";

const EMPTY = { articles: [], topics: [], keywords: [] };

export async function searchAction(siteId, query) {
  const { customerId, scope } = await requireCustomer();
  const site = await getCustomerSite(scope, String(siteId ?? ""));
  const q = normalizeQuery(query);
  if (!site || q.length < MIN_QUERY) return { ok: true, query: q, ...EMPTY };
  try {
    return { ok: true, query: q, ...(await searchSite(site.id, q)) };
  } catch (err) {
    logger.error("search failed", { siteId: site.id, err: err.message });
    return { ok: false, query: q, ...EMPTY };
  }
}
