// Analityka → Artykuły as CSV (L.2): every published article with the
// period's numbers, as the page shows them.
import { getTranslations } from "next-intl/server";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite, siteHost } from "@/lib/sites.js";
import { getArticles } from "@/lib/google/ga-analytics.js";
import { sortArticles } from "@/lib/google/ga-articles.js";
import { csvName, csvResponse, localStamp, toCsv } from "@/lib/csv.js";

const UUID = /^[0-9a-f-]{36}$/;
const round = (v, d = 0) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);

export async function GET(req, { params }) {
  const { id } = await params;
  if (!UUID.test(id)) return new Response(null, { status: 404 });
  const { scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) return new Response(null, { status: 404 });
  const data = await getArticles(site, req.nextUrl.searchParams.get("period"));
  if (data.state !== "ready") return new Response(null, { status: 404 });
  const t = await getTranslations("Analytics.subpages.articles.csvCol");
  const header = [
    t("title"),
    t("keyword"),
    t("group"),
    t("published"),
    t("views"),
    t("change"),
    t("users"),
    t("time"),
    t("done"),
    t("search"),
    t("position"),
    t("conversions"),
    t("url"),
  ];
  const body = sortArticles(data.rows ?? [], "views").map((a) => [
    a.title,
    a.keyword,
    a.groupName,
    localStamp(a.publishAt, site.timezone),
    a.views,
    a.change,
    a.users,
    a.users ? a.perUser : null,
    a.done == null ? null : round(a.done * 100),
    a.searchShare == null ? null : round(a.searchShare * 100),
    round(a.position, 1),
    a.conversions,
    a.url,
  ]);
  const p = data.period?.key ?? "28";
  return csvResponse(
    toCsv(header, body),
    csvName(siteHost(site.url), `analityka-artykuly-${p === "all" ? "od-startu" : `${p}-dni`}`),
  );
}
