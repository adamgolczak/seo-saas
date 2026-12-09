// Dev only: fill one site with demo Google Analytics 4 numbers, so the
// article's "Statystyki" box, Artykuły → Statystyki and Połączenia →
// Google can be looked at before a real GA4 connection exists (L.1).
//   node --env-file=.env scripts/ga-demo.mjs <siteId>           fill
//   node --env-file=.env scripts/ga-demo.mjs <siteId> --remove  remove
// Numbers go to the site's published articles (by their public path). The
// fake connection has no token; synced_at is set 30 days ahead so the
// daily sweep doesn't try to sync it. Remove it before a real connection.
import { eq } from "drizzle-orm";
import { closeDb, getDb } from "../src/db/index.js";
import { gaConnections, gaPageStats, sites } from "../src/db/schema/index.js";
import { articlePaths } from "../src/lib/google/ga.js";

const [siteId, flag] = process.argv.slice(2);
if (!siteId) {
  console.error("usage: ga-demo.mjs <siteId> [--remove]");
  process.exit(1);
}
if (process.env.NODE_ENV === "production") {
  console.error("ga-demo: not in production");
  process.exit(1);
}
const db = getDb();
try {
  await db.delete(gaPageStats).where(eq(gaPageStats.siteId, siteId));
  await db.delete(gaConnections).where(eq(gaConnections.siteId, siteId));
  if (flag === "--remove") {
    console.log("ga-demo: removed");
  } else {
    const [site] = await db.select().from(sites).where(eq(sites.id, siteId));
    if (!site) throw new Error("no such site");
    const { paths, sinceDate } = await articlePaths(site, db);
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await db.insert(gaConnections).values({
      siteId,
      customerId: site.customerId,
      status: "connected",
      googleEmail: "demo@example.test",
      property: "properties/1",
      propertyName: "Demo",
      accountName: "Demo",
      measurementId: "G-DEMO000001",
      connectedAt: new Date(),
      syncedAt: new Date(Date.now() + 30 * 86_400_000),
      dataThrough: yesterday,
      sinceDate,
      totals: {
        last28: { views: 900, users: 400, engagementSeconds: 30000, sessions: 500, keyEvents: 4 },
        prev28: { views: 700, users: 350, engagementSeconds: 25000, sessions: 420, keyEvents: 2 },
        since: { views: 3000, users: 1200, engagementSeconds: 90000, sessions: 1500, keyEvents: 9 },
      },
    });
    // The newest article (last in the list) gets no "prev28": "nowy".
    let i = 0;
    for (const p of paths) {
      i += 1;
      const periods = [
        ["last28", 60 * i],
        ...(i < paths.length ? [["prev28", 45 * i]] : []),
        ["since", 200 * i],
      ];
      for (const [period, views] of periods) {
        await db.insert(gaPageStats).values({
          siteId,
          pagePath: p.pathKey,
          period,
          views,
          users: Math.round(views * 0.7),
          engagementSeconds: views * 50,
          sessions: views,
          keyEvents: i === 1 ? 1 : 0,
          channels:
            period === "prev28"
              ? null
              : {
                  "Organic Search": Math.round(views * 0.6),
                  Direct: Math.round(views * 0.2),
                  "AI Assistant": Math.round(views * 0.05),
                  Referral: Math.round(views * 0.15),
                },
        });
      }
    }
    console.log(`ga-demo: ${paths.length} articles, since ${sinceDate ?? "—"}`);
  }
} finally {
  await closeDb();
}
