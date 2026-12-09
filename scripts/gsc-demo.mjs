// Dev only: fill one site with demo Search Console data, so Wyniki,
// Przegląd and Połączenia → Google can be looked at before a real
// Google connection exists (17b).
//   node --env-file=.env scripts/gsc-demo.mjs <siteId>           fill
//   node --env-file=.env scripts/gsc-demo.mjs <siteId> --remove  remove
// The fake connection has no token; synced_at is set 30 days ahead so the
// daily sweep doesn't try to sync it. Remove it before a real connection.
import pg from "pg";

const [site, flag] = process.argv.slice(2);
if (!site) {
  console.error("usage: gsc-demo.mjs <siteId> [--remove]");
  process.exit(1);
}
if (process.env.NODE_ENV === "production") {
  console.error("gsc-demo: not in production");
  process.exit(1);
}
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  await db.query("delete from gsc_lists where site_id = $1", [site]);
  await db.query("delete from gsc_weeks where site_id = $1", [site]);
  await db.query("delete from google_connections where site_id = $1", [site]);
  if (flag === "--remove") {
    console.log("gsc-demo: removed");
  } else {
    const {
      rows: [s],
    } = await db.query("select customer_id, url from sites where id = $1", [site]);
    if (!s) throw new Error("site not found");
    const origin = new URL(s.url).origin;
    const host = new URL(s.url).hostname.replace(/^www\./, "");
    const {
      rows: [art],
    } = await db.query(
      "select wp_permalink from articles where site_id = $1 and wp_permalink is not null limit 1",
      [site],
    );
    const ours = art?.wp_permalink ?? `${origin}/blog/przyklad/`;
    // Last complete Monday–Sunday week (Google is 2–3 days behind).
    const end = new Date();
    end.setUTCDate(end.getUTCDate() - 3);
    const lastEnd = new Date(end);
    lastEnd.setUTCDate(lastEnd.getUTCDate() - lastEnd.getUTCDay()); // a Sunday
    const last = new Date(lastEnd);
    last.setUTCDate(last.getUTCDate() - 6);
    const ymd = (d) => d.toISOString().slice(0, 10);
    await db.query(
      `insert into google_connections (site_id, customer_id, status, google_sub, google_email,
         property, permission_level, candidates, added_by_app, connected_at, data_through, synced_at)
       values ($1, $2, 'connected', 'demo', 'demo@example.com', $3, 'siteOwner', $4, false, now(), $5,
         now() + interval '30 days')`,
      [
        site,
        s.customer_id,
        `sc-domain:${host}`,
        JSON.stringify([
          { siteUrl: `sc-domain:${host}`, permissionLevel: "siteOwner" },
          { siteUrl: `${origin}/`, permissionLevel: "siteFullUser" },
        ]),
        ymd(lastEnd),
      ],
    );
    // 70 weeks: flat for a year, then growing.
    for (let i = 69; i >= 0; i--) {
      const d = new Date(last);
      d.setUTCDate(d.getUTCDate() - 7 * i);
      const k = 69 - i;
      const growth = Math.max(0, k - 52);
      const noise = Math.sin(k * 1.7) * 0.06 + 1;
      const imp = Math.round((820 + growth * 95) * noise);
      await db.query(
        `insert into gsc_weeks (site_id, week_start, clicks, impressions, position, queries)
         values ($1, $2, $3, $4, $5, $6)`,
        [
          site,
          ymd(d),
          Math.round(imp * (0.021 + growth * 0.0008)),
          imp,
          (24.5 - growth * 0.45 + Math.sin(k) * 0.6).toFixed(2),
          Math.round((58 + growth * 6) * noise),
        ],
      );
    }
    const words = [
      "przykładowa fraza 1",
      "usługa w mieście",
      "jak wybrać usługę",
      "ile kosztuje usługa",
      "porada dla klienta",
      "najlepsza firma w okolicy",
      "usługa cena",
      "opinie o usłudze",
      "usługa krok po kroku",
      "co wybrać",
      "porównanie ofert",
      "usługa dla firm",
      "usługa dla domu",
      "pytania przed zakupem",
      "usługa szybko",
      "poradnik",
      "lista kontrolna",
      "najczęstsze błędy",
      "kiedy warto",
      "na co zwrócić uwagę",
      "wzór umowy",
      "termin realizacji",
    ];
    const queries = words.map((w, i) => ({
      query: w,
      clicks: Math.max(0, 60 - i * 3),
      impressions: 1400 - i * 50,
      position: +(3 + i * 0.9).toFixed(1),
      prevPosition: i % 5 === 3 ? null : +(3 + i * 0.9 + ((i % 3) - 1) * 1.3).toFixed(1),
      page: i % 4 === 0 ? ours : `${origin}/${i % 2 ? "uslugi" : "kontakt"}/`,
    }));
    const pages = [ours, `${origin}/`, `${origin}/uslugi/`, `${origin}/kontakt/`].map((p, i) => ({
      page: p,
      clicks: 120 - i * 20,
      impressions: 3000 - i * 400,
      position: +(6 + i * 2.1).toFixed(1),
      prevClicks: i === 0 ? null : 110 - i * 25,
      prevImpressions: i === 0 ? null : 2800,
    }));
    const start = new Date(lastEnd);
    start.setUTCDate(start.getUTCDate() - 27);
    await db.query(
      `insert into gsc_lists (site_id, period_start, period_end, queries, query_count, pages, page_count)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        site,
        ymd(start),
        ymd(lastEnd),
        JSON.stringify(queries),
        312,
        JSON.stringify(pages),
        pages.length,
      ],
    );
    console.log("gsc-demo: filled", host);
  }
} finally {
  await db.end();
}
