// Progress reporting (D165, step 17a): where the site stands in Google.
//
//   rank_snapshots  DataForSEO Labs "ranked keywords" of the domain: every
//                   phrase the site already shows for (up to 300 rows). At
//                   the start (baseline) and once a month.
//   rank_checks     one weekly SERP check of the phrases we write for and
//                   the money-page phrases (Standard queue, top 30).
//   rank_positions  one phrase of a check: its position, or NULL when the
//                   site isn't in the top 30.
// Written by src/lib/ranks/tracking.js only; read by src/lib/ranks/results.js.
import { index, integer, jsonb, pgTable, smallint, text, unique, uuid } from "drizzle-orm/pg-core";
import { createdAt, id, inCheck, tstz } from "./_helpers.js";
import { customers } from "./billing.js";
import { sites } from "./sites.js";

export const RANK_KINDS = ["baseline", "regular"];
export const RANK_SOURCES = ["topic", "money_page"];

export const rankSnapshots = pgTable(
  "rank_snapshots",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    kind: text("kind").notNull(),
    status: text("status").notNull().default("pending"),
    target: text("target").notNull(),
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    // Whole-domain numbers from `metrics.organic`: every phrase the site
    // shows for in Google's top 100, and how many sit in the top 3 / 10.
    totalCount: integer("total_count"),
    top3: integer("top3"),
    top10: integer("top10"),
    top30: integer("top30"),
    metrics: jsonb("metrics"),
    // [{ keyword, queryKey, position, url, volume }], best positions first.
    items: jsonb("items"),
    error: text("error"),
    createdAt: createdAt(),
    finishedAt: tstz("finished_at"),
  },
  (t) => [
    index("rank_snapshots_site_idx").on(t.siteId, t.createdAt),
    inCheck("rank_snapshots_kind_check", t.kind, RANK_KINDS),
    inCheck("rank_snapshots_status_check", t.status, ["pending", "done", "failed"]),
  ],
);

export const rankChecks = pgTable(
  "rank_checks",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    kind: text("kind").notNull(),
    // posting → queued (tasks sent, waiting for DataForSEO) → done | failed
    status: text("status").notNull().default("posting"),
    target: text("target").notNull(),
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    depth: smallint("depth").notNull(),
    phraseCount: integer("phrase_count").notNull().default(0),
    error: text("error"),
    createdAt: createdAt(),
    postedAt: tstz("posted_at"),
    finishedAt: tstz("finished_at"),
  },
  (t) => [
    index("rank_checks_site_idx").on(t.siteId, t.createdAt),
    index("rank_checks_status_idx").on(t.status),
    inCheck("rank_checks_kind_check", t.kind, RANK_KINDS),
    inCheck("rank_checks_status_check", t.status, ["posting", "queued", "done", "failed"]),
  ],
);

export const rankPositions = pgTable(
  "rank_positions",
  {
    id: id(),
    checkId: uuid("check_id")
      .notNull()
      .references(() => rankChecks.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    keyword: text("keyword").notNull(),
    queryKey: text("query_key").notNull(),
    source: text("source").notNull(),
    searchVolume: integer("search_volume"),
    // DataForSEO task id (Standard queue), set when posted.
    taskId: text("task_id").unique(),
    status: text("status").notNull().default("queued"),
    // Google position (rank_group) of the site's best result; NULL = not
    // in the checked depth ("poza top 30").
    position: smallint("position"),
    url: text("url"),
    collectedAt: tstz("collected_at"),
  },
  (t) => [
    unique("rank_positions_check_query_unique").on(t.checkId, t.queryKey),
    index("rank_positions_site_query_idx").on(t.siteId, t.queryKey),
    index("rank_positions_status_idx").on(t.status),
    inCheck("rank_positions_source_check", t.source, RANK_SOURCES),
    inCheck("rank_positions_status_check", t.status, ["queued", "done", "failed"]),
  ],
);
