// Dev only: fill one site with demo Google Analytics 4 numbers, so the
// article's "Statystyki" box, the Analityka subpages (L.2) and Połączenia →
// Google can be looked at before a real GA4 connection exists.
//   node --env-file=.env scripts/ga-demo.mjs <siteId>           fill
//   node --env-file=.env scripts/ga-demo.mjs <siteId> --remove  remove
// Numbers go to the site's published articles (by their public path): a
// made-up daily series per article from its publication on, from which the
// periods, the subpage reports and the site totals are summed, so every
// page agrees with the others. The whole-site scope (step 18) adds a few
// made-up pages (OTHER_PAGES) for the rest of the site's views. The fake connection has no token;
// synced_at is set 30 days ahead so the daily sweep doesn't try to sync
// it. Remove it before a real connection.
import { eq } from "drizzle-orm";
import { closeDb, getDb } from "../src/db/index.js";
import { gaConnections, gaDaily, gaPageStats, gaReports, sites } from "../src/db/schema/index.js";
import { ourArticles } from "../src/lib/google/ga-analytics.js";
import { DAILY_KEEP_DAYS } from "../src/lib/google/analytics.js";

const [siteId, flag] = process.argv.slice(2);
if (!siteId) {
  console.error("usage: ga-demo.mjs <siteId> [--remove]");
  process.exit(1);
}
if (process.env.NODE_ENV === "production") {
  console.error("ga-demo: not in production");
  process.exit(1);
}

const DAY = 86_400_000;
const ymd = (t) => new Date(t).toISOString().slice(0, 10);
const addDays = (d, n) => ymd(Date.parse(`${d}T00:00:00Z`) + n * DAY);

// Deterministic noise, so a second run gives the same numbers.
function rng(seed) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

const SOURCES = [
  ["google", "Organic Search", 0.58],
  ["(direct)", "Direct", 0.15],
  ["facebook.com", "Organic Social", 0.07],
  ["chatgpt.com", "AI Assistant", 0.05],
  ["bing", "Organic Search", 0.04],
  ["perplexity.ai", "AI Assistant", 0.02],
  ["forum.example.pl", "Referral", 0.04],
  ["l.instagram.com", "Organic Social", 0.02],
  ["duckduckgo", "Organic Search", 0.02],
  ["newsletter", "Email", 0.01],
];
const CITIES = [
  ["Poznan", "Greater Poland Voivodeship", 0.38],
  ["Swarzedz", "Greater Poland Voivodeship", 0.07],
  ["Warsaw", "Masovian Voivodeship", 0.06],
  ["Lubon", "Greater Poland Voivodeship", 0.05],
  ["Gniezno", "Greater Poland Voivodeship", 0.04],
  ["Wroclaw", "Lower Silesian Voivodeship", 0.03],
  ["Kornik", "Greater Poland Voivodeship", 0.03],
  ["Krakow", "Lesser Poland Voivodeship", 0.02],
  ["Boardman", "Oregon", 0.03],
  ["(not set)", "(not set)", 0.04],
  ["Gdansk", "Pomeranian Voivodeship", 0.02],
];
// Other pages of the site for the whole-site scope (step 18): path, title, share.
const OTHER_PAGES = [
  ["/", "Strona główna", 0.34],
  ["/oferta", "Oferta", 0.2],
  ["/kontakt", "Kontakt", 0.14],
  ["/o-nas", "O nas", 0.1],
  ["/cennik", "Cennik", 0.08],
  ["/galeria", "Galeria", 0.06],
  ["/faq", "Najczęstsze pytania", 0.04],
];
const LINKS = [
  ["click", "tel:+48600100200", 0.012],
  ["click", "mailto:biuro@example.pl", 0.005],
  ["click", "https://maps.app.goo.gl/demo", 0.008],
  ["click", "https://www.facebook.com/demo", 0.004],
  ["click", "https://forms.gle/demo", 0.003],
  ["click", "https://www.gov.pl/web/demo", 0.01],
  ["file_download", "https://example.pl/cennik.pdf", 0.006],
  ["form_start", "", 0.01],
];

const db = getDb();
try {
  for (const t of [gaPageStats, gaReports, gaDaily, gaConnections]) {
    await db.delete(t).where(eq(t.siteId, siteId));
  }
  if (flag === "--remove") {
    console.log("ga-demo: removed");
  } else {
    const [site] = await db.select().from(sites).where(eq(sites.id, siteId));
    if (!site) throw new Error("no such site");
    const list = (await ourArticles(site, db)).reverse(); // oldest first
    const through = ymd(Date.now() - DAY);
    const keep = addDays(through, -(DAILY_KEEP_DAYS - 1));
    const first = list[0]?.publishDay ?? null;
    const sinceDate = first ? addDays(first, -1) : null;

    // Daily views per article: rising for a month after publication, weekend dips.
    const series = new Map();
    list.forEach((a, i) => {
      const r = rng(a.key);
      const target = 6 + 30 / (i + 1) + r() * 10;
      const days = new Map();
      for (let d = a.publishDay; d <= through; d = addDays(d, 1)) {
        const age = (Date.parse(d) - Date.parse(a.publishDay)) / DAY;
        const ramp = Math.min(1, 0.2 + age / 35);
        const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
        const weekend = dow === 0 || dow === 6 ? 0.55 : 1;
        days.set(d, Math.max(0, Math.round(target * ramp * weekend * (0.7 + r() * 0.6))));
      }
      series.set(a.key, days);
    });
    const ranges = {
      last28: [addDays(through, -27), through],
      prev28: [addDays(through, -55), addDays(through, -28)],
      last90: [addDays(through, -89), through],
      prev90: [addDays(through, -179), addDays(through, -90)],
      ...(sinceDate ? { since: [sinceDate, through] } : {}),
    };
    const sumViews = (key, [from, to]) => {
      let n = 0;
      for (const [d, v] of series.get(key)) if (d >= from && d <= to) n += v;
      return n;
    };
    const stat = (views) => ({
      views,
      users: Math.round(views * 0.74),
      engagementSeconds: Math.round(views * 0.74 * 128),
      sessions: Math.round(views * 0.82),
      keyEvents: Math.round(views * 0.004),
      scrolledUsers: Math.round(views * 0.74 * 0.46),
      landingSessions: Math.round(views * 0.7),
      landingEngaged: Math.round(views * 0.7 * 0.78),
      landingViews: Math.round(views * 0.7 * 1.6),
      landingKeyEvents: Math.round(views * 0.012),
    });
    const split = (views) =>
      Object.fromEntries(
        [...new Set(SOURCES.map((s) => s[1]))].map((ch) => [
          ch,
          Math.round(views * SOURCES.filter((s) => s[1] === ch).reduce((n, s) => n + s[2], 0)),
        ]),
      );

    // ga_daily: our articles and the whole site (about three times as much).
    const dailyRows = [];
    const siteDay = new Map();
    for (const a of list) {
      for (const [day, views] of series.get(a.key)) {
        siteDay.set(day, (siteDay.get(day) ?? 0) + views);
        if (day < keep) continue;
        const s = stat(views);
        dailyRows.push({
          siteId,
          pagePath: a.key,
          day,
          views,
          users: s.users,
          engagementSeconds: s.engagementSeconds,
          sessions: s.sessions,
          keyEvents: s.keyEvents,
          channels: split(views),
        });
      }
    }
    for (let d = keep; d <= through; d = addDays(d, 1)) {
      const r = rng(`site${d}`);
      const views = Math.round((siteDay.get(d) ?? 0) * 0.4 + 60 + r() * 40);
      siteDay.set(d, (siteDay.get(d) ?? 0) + views);
      const all = siteDay.get(d);
      dailyRows.push({
        siteId,
        pagePath: "",
        day: d,
        views: all,
        users: Math.round(all * 0.6),
        engagementSeconds: Math.round(all * 0.6 * 52),
        sessions: Math.round(all * 0.7),
        keyEvents: Math.round(all * 0.003),
        channels: split(all),
      });
    }
    for (let i = 0; i < dailyRows.length; i += 1000) {
      await db.insert(gaDaily).values(dailyRows.slice(i, i + 1000));
    }

    // ga_page_stats and ga_reports per period, for our articles ("ours")
    // and the whole site ("site", step 18: our articles plus OTHER_PAGES).
    const totals = {};
    const sumOf = (per) => (k) => per.reduce((n, x) => n + x.s[k], 0);
    // Rows by [source, channel] summed over pages, under an empty path (site scope).
    const padded = (rows) => {
      const m = new Map();
      for (const r of rows) {
        const k = JSON.stringify(r.dims.slice(1));
        const e = m.get(k);
        if (e) e.values = e.values.map((v, i) => v + r.values[i]);
        else m.set(k, { dims: ["", ...r.dims.slice(1)], values: [...r.values] });
      }
      return [...m.values()];
    };
    const build = (per, { prev, site, period }) => {
      const sum = sumOf(per);
      const views = sum("views");
      const users = Math.round(sum("users") * 0.9);
      const sources = per.flatMap(({ a, s }) =>
        SOURCES.map(([src, ch, w]) => ({
          dims: [a.key, src, ch],
          values: [
            Math.round(s.views * w),
            Math.round(s.users * w),
            Math.round(s.engagementSeconds * w * (ch === "AI Assistant" ? 1.3 : 1)),
          ],
        })).filter((r) => r.values[0] > 0),
      );
      const keyEvents = [
        { dims: ["generate_lead", "/kontakt", "google"], values: [sum("landingKeyEvents") + 6] },
        { dims: ["purchase", "(not set)", "(unassigned imported)"], values: [40] },
      ];
      const rows = {
        ours: [
          {
            dims: [],
            values: [
              views,
              users,
              sum("engagementSeconds"),
              sum("sessions"),
              sum("keyEvents"),
              Math.round(sum("scrolledUsers") * 0.9),
            ],
          },
        ],
        sources: site ? padded(sources) : sources,
        ...(site
          ? {
              site_key_events: keyEvents,
              landing_total: [
                {
                  dims: [],
                  values: [
                    sum("landingSessions"),
                    sum("landingEngaged"),
                    sum("landingViews"),
                    sum("landingKeyEvents"),
                  ],
                },
              ],
            }
          : {}),
      };
      if (prev) return rows;
      const landing = sum("landingSessions");
      const landingSources = per.flatMap(({ a, s }) =>
        SOURCES.slice(0, 5).map(([src, ch, w]) => ({
          dims: [a.key, src, ch],
          values: [Math.round(s.landingSessions * w), Math.round(s.landingKeyEvents * w)],
        })),
      );
      const links = per.flatMap(({ a, s }) =>
        LINKS.filter(([e]) => e !== "form_start").map(([e, url, w]) => ({
          dims: [a.key, e, url],
          values: [Math.round(s.views * w)],
        })),
      );
      Object.assign(rows, {
        landing_sources: site ? padded(landingSources) : landingSources,
        campaigns: [
          { dims: ["(organic)", "google"], values: [Math.round(landing * 0.6), 2] },
          { dims: ["newsletter_grudzien", "newsletter"], values: [Math.round(landing * 0.03), 1] },
          { dims: ["fb_post", "facebook"], values: [Math.round(landing * 0.02), 0] },
        ],
        devices: [
          {
            dims: ["mobile"],
            values: [Math.round(users * 0.68), Math.round(users * 0.68 * 110), 0],
          },
          {
            dims: ["desktop"],
            values: [Math.round(users * 0.29), Math.round(users * 0.29 * 170), 0],
          },
          {
            dims: ["tablet"],
            values: [Math.round(users * 0.03), Math.round(users * 0.03 * 120), 0],
          },
        ],
        returning: [
          {
            dims: ["new"],
            values: [
              Math.round(users * 0.74),
              Math.round(users * 0.74 * 114),
              Math.round(users * 0.74),
            ],
          },
          {
            dims: ["returning"],
            values: [
              Math.round(users * 0.26),
              Math.round(users * 0.26 * 190),
              Math.round(users * 0.26 * 2.4),
            ],
          },
        ],
        cities: CITIES.map(([city, region, w]) => ({
          dims: [city, region, "PL"],
          values: [Math.round(users * w), Math.round(users * w * 130)],
        })),
        hours: Array.from({ length: 7 * 24 }, (_, i) => {
          const dow = Math.floor(i / 24);
          const hour = i % 24;
          const day = dow === 0 || dow === 6 ? 0.6 : 1;
          const h = hour < 6 ? 0.05 : hour < 9 ? 0.5 : hour < 17 ? 1 : hour < 22 ? 1.3 : 0.4;
          return {
            dims: [String(dow), String(hour).padStart(2, "0")],
            values: [Math.round((views / 120) * day * h)],
          };
        }),
        links: site ? padded(links) : links,
        landing_actions: per.flatMap(({ a, s }) =>
          LINKS.map(([e, url, w]) => ({
            dims: [a.key, e, url],
            values: [Math.round(s.landingSessions * w)],
          })),
        ),
        next_pages: per.flatMap(({ a, s }) =>
          [...OTHER_PAGES.slice(0, 3).map(([key]) => key), ...list.map((b) => b.key)]
            .filter((key) => key !== a.key)
            .map((key, i) => ({
              dims: [a.key, key],
              values: [
                Math.round(s.landingSessions * (i < 3 ? 0.1 : 0.05)),
                Math.round(s.landingSessions * (i < 3 ? 0.08 : 0.04)),
                key === "/kontakt" ? 1 : 0,
              ],
            })),
        ),
        landing_key_events: per
          .filter(({ s }) => s.landingKeyEvents > 0)
          .map(({ a, s }) => ({ dims: [a.key, "generate_lead"], values: [s.landingKeyEvents] })),
      });
      if (site) {
        rows.ai_pages = sources.filter((r) => r.dims[2] === "AI Assistant");
        if (period === "last90") {
          rows.titles = per.map(({ a, s }) => ({
            dims: [a.key, `${a.title} – ${site.name}`],
            values: [s.views],
          }));
        }
      } else {
        rows.page_cities = per.flatMap(({ a, s }) =>
          CITIES.map(([city, , w]) => ({
            dims: [a.key, city, "PL"],
            values: [Math.round(s.users * w)],
          })),
        );
      }
      return rows;
    };

    for (const [period, range] of Object.entries(ranges)) {
      const prev = period.startsWith("prev");
      const per = list.map((a) => ({ a, s: stat(sumViews(a.key, range)) }));
      const ours = sumOf(per)("views");
      let siteViews = 0;
      for (const [d, v] of siteDay) if (d >= range[0] && d <= range[1]) siteViews += v;
      siteViews = Math.max(siteViews, ours);
      totals[period] = {
        views: siteViews,
        users: Math.round(siteViews * 0.6),
        engagementSeconds: Math.round(siteViews * 0.6 * 52),
        sessions: Math.round(siteViews * 0.7),
        keyEvents: Math.round(siteViews * 0.003),
      };
      // The rest of the site's views spread over the other pages.
      const others = OTHER_PAGES.map(([key, title, w]) => {
        const r = rng(`${key}${period}`);
        return {
          a: { key, title },
          s: stat(Math.round((siteViews - ours) * w * (0.85 + r() * 0.3))),
        };
      });
      const sitePer = [...per, ...others];
      for (const [scope, pages] of [
        ["ours", per],
        ["site", sitePer],
      ]) {
        for (const { a, s } of pages) {
          await db.insert(gaPageStats).values({
            siteId,
            scope,
            pagePath: a.key,
            period,
            ...s,
            channels: prev || scope === "site" ? null : split(s.views),
          });
        }
        const rows = build(pages, { prev, site: scope === "site" ? site : null, period });
        if (scope === "ours" && !list.length) continue;
        for (const [kind, r] of Object.entries(rows)) {
          await db.insert(gaReports).values({ siteId, scope, period, kind, rows: r });
        }
      }
    }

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
      syncedAt: new Date(Date.now() + 30 * DAY),
      dataThrough: through,
      dailyThrough: through,
      dailyPaths: ["", ...list.map((a) => a.key)],
      sinceDate,
      totals,
    });
    console.log(
      `ga-demo: ${list.length} articles, since ${sinceDate ?? "—"}, ${dailyRows.length} daily rows`,
    );
  }
} finally {
  await closeDb();
}
