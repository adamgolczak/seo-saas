// Słowa kluczowe as CSV (J.7, D151): the rows the page shows for the same
// filters and sort, skipped phrases included, CPC in złoty when the NBP rate
// is known. Only people who can open the site.
import { getTranslations } from "next-intl/server";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite, siteHost } from "@/lib/sites.js";
import { listKeywordBank } from "@/lib/planning/calendar.js";
import {
  filterBank,
  ourKeysOf,
  parseBankQuery,
  phraseOverlaps,
  siteTopics,
  sortBank,
} from "@/lib/overview.js";
import { knownKd } from "@/lib/keyword-metrics.js";
import { latestUsdPln, moneyFromUsd } from "@/lib/fx.js";
import { csvName, csvResponse, toCsv } from "@/lib/csv.js";

const UUID = /^[0-9a-f-]{36}$/;

export async function GET(req, { params }) {
  const { id } = await params;
  if (!UUID.test(id)) return new Response(null, { status: 404 });
  const { scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) return new Response(null, { status: 404 });
  const query = parseBankQuery(Object.fromEntries(req.nextUrl.searchParams));
  const [all, items, rate] = await Promise.all([
    listKeywordBank(site.id),
    siteTopics(site.id),
    latestUsdPln(),
  ]);
  const ours = ourKeysOf(items);
  const { byKey } = phraseOverlaps(items);
  const rows = sortBank(filterBank(all, query, ours), query);
  const t = await getTranslations("Keywords");
  const c = (k) => t(`csv.${k}`);
  const header = [
    c("keyword"),
    c("cluster"),
    c("volume"),
    c("kd"),
    rate ? c("cpcPln") : c("cpcUsd"),
    c("intent"),
    c("role"),
    c("planned"),
    c("sharedWith"),
    c("covered"),
    c("skipReason"),
  ];
  const body = rows.map((k) => {
    const money = moneyFromUsd(k.cpc, rate);
    const shared = byKey.get(k.queryKey);
    return [
      k.keyword,
      k.cluster,
      k.searchVolume == null ? null : Number(k.searchVolume),
      knownKd(k.keywordDifficulty),
      money ? Math.round(money.amount * 100) / 100 : null,
      k.intent ? t(`intent.${k.intent}`) : null,
      k.skipReason ? t("role.skip") : k.role ? t(`role.${k.role}`) : null,
      ours.has(k.queryKey) ? c("yes") : c("no"),
      shared ? shared.topics.map((x) => x.title).join(" | ") : null,
      k.coveredByUrl,
      k.skipReason,
    ];
  });
  return csvResponse(toCsv(header, body), csvName(siteHost(site.url), "slowa-kluczowe"));
}
