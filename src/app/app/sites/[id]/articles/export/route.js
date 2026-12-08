// Artykuły as CSV (J.7, D151): every tab in one file, the tab as "Stan".
// Customers get what the page shows them (ended articles only for admins).
import { getTranslations } from "next-intl/server";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite, siteHost } from "@/lib/sites.js";
import { listSiteArticles } from "@/lib/articles/review.js";
import { TABS } from "@/lib/articles/status.js";
import { knownKd } from "@/lib/keyword-metrics.js";
import { csvName, csvResponse, localStamp, toCsv } from "@/lib/csv.js";

const UUID = /^[0-9a-f-]{36}$/;

export async function GET(_req, { params }) {
  const { id } = await params;
  if (!UUID.test(id)) return new Response(null, { status: 404 });
  const { user, scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) return new Response(null, { status: 404 });
  const lists = await listSiteArticles(site.id, { withEnded: user.role === "admin" });
  const t = await getTranslations("Articles");
  const c = (k) => t(`csv.${k}`);
  const header = [
    c("title"),
    c("keyword"),
    c("volume"),
    c("kd"),
    c("state"),
    c("publish"),
    c("author"),
    c("words"),
    c("url"),
  ];
  const body = TABS.flatMap((tab) =>
    lists[tab].map((r) => [
      r.title,
      r.keyword,
      r.volume == null ? null : Number(r.volume),
      knownKd(r.difficulty),
      t(`tabs.${tab}`),
      localStamp(r.publishAt, site.timezone),
      r.authorName,
      r.wordCount,
      r.status === "published" ? r.permalink : null,
    ]),
  );
  return csvResponse(toCsv(header, body), csvName(siteHost(site.url), "artykuly"));
}
