// Keyword planning and calendar (SCHEMA.md §5). The deferrable EXCLUDE
// constraints on calendar_items are hand-written SQL in a custom migration.
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, id, inCheck, tstz, updatedAt } from "./_helpers.js";
import { authUsers } from "./auth.js";
import { customers } from "./billing.js";
import { sites } from "./sites.js";
import { briefVersions } from "./brief.js";
import { apiCalls } from "./costs.js";

export const planRuns = pgTable(
  "plan_runs",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    mode: text("mode").notNull(),
    seed: text("seed"),
    calendarItemId: uuid("calendar_item_id").references(() => calendarItems.id, {
      onDelete: "restrict",
    }),
    briefVersionId: uuid("brief_version_id").references(() => briefVersions.id, {
      onDelete: "restrict",
    }),
    dataMarket: jsonb("data_market"),
    dfsLocationCode: integer("dfs_location_code"),
    dfsLanguageCode: text("dfs_language_code"),
    input: jsonb("input"),
    // initial | daily | refill | settings | manual | admin (why the run started)
    reason: text("reason"),
    requestedBy: text("requested_by").references(() => authUsers.id, { onDelete: "set null" }),
    status: text("status").notNull().default("queued"),
    acceptedAttemptId: uuid("accepted_attempt_id").references(() => planAttempts.id, {
      onDelete: "restrict",
    }),
    error: text("error"),
    createdAt: createdAt(),
    // Last progress, as in brief_runs.
    updatedAt: updatedAt(),
    // Set when the stuck-run sweep re-queued the run (it does that once,
    // then marks the run failed).
    sweptAt: tstz("swept_at"),
    finishedAt: tstz("finished_at"),
  },
  (t) => [
    index("plan_runs_site_idx").on(t.siteId, t.createdAt),
    // One seeds/plan run at a time per site (manual runs, one per customer
    // title, may run alongside).
    uniqueIndex("plan_runs_one_active")
      .on(t.siteId)
      .where(sql`mode <> 'manual' AND status IN ('queued', 'fetching_data', 'planning')`),
    inCheck("plan_runs_mode_check", t.mode, ["seeds", "plan", "manual"]),
    inCheck("plan_runs_status_check", t.status, [
      "queued",
      "fetching_data",
      "planning",
      "ok",
      // The data didn't fit the site: nothing planned. Not counted against
      // the plan-run caps, only against LIMITS.emptyPlanRunsPerDay (D57).
      "no_fit",
      "wrong_market",
      "failed_check",
      "failed",
    ]),
  ],
);

/**
 * Admin "Resetuj limit" (D58): planning caps for the site count only runs
 * created after the newest reset. Runs and their costs stay untouched.
 */
export const planLimitResets = pgTable(
  "plan_limit_resets",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    resetBy: text("reset_by").references(() => authUsers.id, { onDelete: "set null" }),
    reason: text("reason").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("plan_limit_resets_site_idx").on(t.siteId, t.createdAt)],
);

/**
 * Admin "Zacznij planowanie od nowa": what a restart took out of the live
 * plan (keyword bank, clusters, seeds, money-page phrases, the ids of the
 * unwritten planner topics), kept here instead of deleted. Topics stay in
 * `calendar_items` as skipped with `skip_reason = 'archived'`.
 */
export const planningArchives = pgTable(
  "planning_archives",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    archivedBy: text("archived_by").references(() => authUsers.id, { onDelete: "set null" }),
    reason: text("reason").notNull(),
    counts: jsonb("counts").notNull(),
    content: jsonb("content").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("planning_archives_site_idx").on(t.siteId, t.createdAt)],
);

export const planAttempts = pgTable(
  "plan_attempts",
  {
    id: id(),
    planRunId: uuid("plan_run_id")
      .notNull()
      .references(() => planRuns.id, { onDelete: "restrict" }),
    attemptNo: smallint("attempt_no").notNull(),
    model: text("model").notNull(),
    output: jsonb("output"),
    checkOk: boolean("check_ok"),
    checkFailures: jsonb("check_failures"),
    checkWarnings: jsonb("check_warnings"),
    apiCallId: uuid("api_call_id").references(() => apiCalls.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("plan_attempts_run_attempt_unique").on(t.planRunId, t.attemptNo),
    uniqueIndex("plan_attempts_api_call_unique")
      .on(t.apiCallId)
      .where(sql`api_call_id IS NOT NULL`),
  ],
);

export const seeds = pgTable(
  "seeds",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    seed: text("seed").notNull(),
    queryKey: text("query_key").notNull(),
    queryKeyVersion: smallint("query_key_version").notNull().default(1),
    lastResearchedAt: tstz("last_researched_at"),
    lastPlanRunId: uuid("last_plan_run_id").references(() => planRuns.id, {
      onDelete: "restrict",
    }),
    createdAt: createdAt(),
  },
  (t) => [unique("seeds_site_query_key_unique").on(t.siteId, t.queryKey)],
);

export const keywordClusters = pgTable(
  "keyword_clusters",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    pillarKeyword: text("pillar_keyword"),
    pillarQueryKey: text("pillar_query_key"),
    createdAt: createdAt(),
  },
  (t) => [unique("keyword_clusters_site_pillar_unique").on(t.siteId, t.pillarQueryKey)],
);

export const keywords = pgTable(
  "keywords",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    clusterId: uuid("cluster_id").references(() => keywordClusters.id, { onDelete: "set null" }),
    keyword: text("keyword").notNull(),
    queryKey: text("query_key").notNull(),
    queryKeyVersion: smallint("query_key_version").notNull().default(1),
    variants: text("variants")
      .array()
      .notNull()
      .default(sql`'{}'`),
    dataCountry: text("data_country"),
    dataLanguage: text("data_language"),
    searchVolume: integer("search_volume"),
    aiSearchVolume: integer("ai_search_volume"),
    keywordDifficulty: smallint("keyword_difficulty"),
    cpc: numeric("cpc", { precision: 10, scale: 2 }),
    competition: text("competition"),
    dfsIntent: text("dfs_intent"),
    intent: text("intent"),
    role: text("role"),
    priority: smallint("priority"),
    coveredByUrl: text("covered_by_url"),
    skipReason: text("skip_reason"),
    firstPlanRunId: uuid("first_plan_run_id").references(() => planRuns.id, {
      onDelete: "restrict",
    }),
    lastPlanRunId: uuid("last_plan_run_id").references(() => planRuns.id, {
      onDelete: "restrict",
    }),
    dataFetchedAt: tstz("data_fetched_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("keywords_site_query_key_unique").on(t.siteId, t.queryKey)],
);

// Planner `money_page_opportunities` from accepted plans (ux-plan §3.1
// "Frazy dla Twoich stron"): phrases the customer's own offer pages could
// rank for. One row per query per site; the newest plan wins.
export const moneyPagePhrases = pgTable(
  "money_page_phrases",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    keyword: text("keyword").notNull(),
    queryKey: text("query_key").notNull(),
    searchVolume: integer("search_volume"),
    moneyPage: text("money_page").notNull(),
    note: text("note"),
    planRunId: uuid("plan_run_id").references(() => planRuns.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("money_page_phrases_site_query_key_unique").on(t.siteId, t.queryKey)],
);

export const calendarItems = pgTable(
  "calendar_items",
  {
    // Also sent to the writer as job.id.
    id: id(),
    siteId: uuid("site_id").notNull(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    origin: text("origin").notNull(),
    plannerItemId: text("planner_item_id"),
    planRunId: uuid("plan_run_id").references(() => planRuns.id, { onDelete: "restrict" }),
    plannerJob: jsonb("planner_job"),
    job: jsonb("job"),
    primaryKeyword: text("primary_keyword").notNull(),
    primaryQueryKey: text("primary_query_key").notNull(),
    clusterId: uuid("cluster_id").references(() => keywordClusters.id, { onDelete: "set null" }),
    customerTitle: text("customer_title"),
    customerKeyword: text("customer_keyword"),
    notes: text("notes"),
    customerEditedAt: tstz("customer_edited_at"),
    sourceMode: text("source_mode").notNull().default("mixed"),
    topicApproval: text("topic_approval").notNull().default("not_required"),
    topicApprovedBy: text("topic_approved_by").references(() => authUsers.id, {
      onDelete: "set null",
    }),
    topicApprovedAt: tstz("topic_approved_at"),
    // reserve = planned topic without a date yet; it fills the next free slot.
    status: text("status").notNull().default("scheduled"),
    // skipped | swapped | rejected (why a skipped item left the calendar)
    skipReason: text("skip_reason"),
    scheduledPublishAt: tstz("scheduled_publish_at"),
    writeStartAt: tstz("write_start_at"),
    // Clash and gate warnings shown to the customer (codes + params, D17).
    warnings: jsonb("warnings")
      .notNull()
      .default(sql`'[]'::jsonb`),
    remindedAt: tstz("reminded_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("calendar_items_id_site_unique").on(t.id, t.siteId),
    foreignKey({
      name: "calendar_items_site_customer_fk",
      columns: [t.siteId, t.customerId],
      foreignColumns: [sites.id, sites.customerId],
    }).onDelete("restrict"),
    index("calendar_items_status_write_start_idx").on(t.status, t.writeStartAt),
    index("calendar_items_site_publish_idx").on(t.siteId, t.scheduledPublishAt),
    inCheck("calendar_items_origin_check", t.origin, ["planner", "customer"]),
    inCheck("calendar_items_source_mode_check", t.sourceMode, ["mixed", "only_mine"]),
    inCheck("calendar_items_topic_approval_check", t.topicApproval, [
      "not_required",
      "pending",
      "approved",
      "rejected",
    ]),
    inCheck("calendar_items_status_check", t.status, [
      "scheduled",
      "reserve",
      "skipped",
      "handed_off",
    ]),
    check("calendar_items_write_before_publish", sql`${t.writeStartAt} < ${t.scheduledPublishAt}`),
    // Dates: always on scheduled and handed-off items, never on reserve
    // ones; a skipped item keeps its old date (for "Przywróć") or none.
    check(
      "calendar_items_dates_check",
      sql`(${t.status} = 'reserve' AND ${t.scheduledPublishAt} IS NULL AND ${t.writeStartAt} IS NULL) OR (${t.status} IN ('scheduled', 'handed_off') AND ${t.scheduledPublishAt} IS NOT NULL AND ${t.writeStartAt} IS NOT NULL) OR (${t.status} = 'skipped' AND (${t.scheduledPublishAt} IS NULL) = (${t.writeStartAt} IS NULL))`,
    ),
  ],
);

export const customerSources = pgTable(
  "customer_sources",
  {
    id: id(),
    calendarItemId: uuid("calendar_item_id")
      .notNull()
      .references(() => calendarItems.id, { onDelete: "restrict" }),
    position: smallint("position").notNull(),
    kind: text("kind").notNull(),
    url: text("url"),
    text: text("text"),
    title: text("title"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("customer_sources_item_position_unique").on(t.calendarItemId, t.position),
    check("customer_sources_position_check", sql`${t.position} BETWEEN 1 AND 10`),
    inCheck("customer_sources_kind_check", t.kind, ["url", "text"]),
    check(
      "customer_sources_kind_value_check",
      sql`(${t.kind} = 'url' AND ${t.url} IS NOT NULL) OR (${t.kind} = 'text' AND ${t.text} IS NOT NULL)`,
    ),
  ],
);

// "Artykuł z Twoich materiałów" (D78, D79): the customer's notes or a
// transcript, links to put in the article, and the topics suggested from it.
// Picking a topic puts one customer item on the calendar (calendar_item_id).
export const MATERIAL_STATUSES = ["suggesting", "ready", "failed", "used", "discarded"];
export const customerMaterials = pgTable(
  "customer_materials",
  {
    id: id(),
    siteId: uuid("site_id").notNull(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    createdBy: text("created_by").references(() => authUsers.id, { onDelete: "set null" }),
    text: text("text").notNull(),
    notes: text("notes"),
    // [{url, description}], at most 3, on the site's own domain.
    links: jsonb("links")
      .notNull()
      .default(sql`'[]'::jsonb`),
    sourceMode: text("source_mode").notNull().default("mixed"),
    // "YYYY-MM-DD" in the site's timezone, or null for the next free slot.
    wantedDate: text("wanted_date"),
    status: text("status").notNull().default("suggesting"),
    // [{primary_keyword, title, angle, target_word_count, clash, search_volume,
    //   keyword_difficulty, research}] (research = the bought DataForSEO data,
    //   reused by the manual planner when this topic is picked).
    suggestions: jsonb("suggestions"),
    planner: jsonb("planner"),
    // What the customer picked: {index (null = own title), title, keyword,
    //   angle, target_word_count}.
    pick: jsonb("pick"),
    calendarItemId: uuid("calendar_item_id")
      .unique("customer_materials_item_unique")
      .references(() => calendarItems.id, { onDelete: "restrict" }),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({
      name: "customer_materials_site_customer_fk",
      columns: [t.siteId, t.customerId],
      foreignColumns: [sites.id, sites.customerId],
    }).onDelete("restrict"),
    index("customer_materials_site_idx").on(t.siteId, t.createdAt),
    inCheck("customer_materials_status_check", t.status, MATERIAL_STATUSES),
    inCheck("customer_materials_source_mode_check", t.sourceMode, ["mixed", "only_mine"]),
    check(
      "customer_materials_wanted_date_check",
      sql`${t.wantedDate} IS NULL OR ${t.wantedDate} ~ '^\\d{4}-\\d{2}-\\d{2}$'`,
    ),
    check(
      "customer_materials_used_check",
      sql`(${t.status} = 'used') = (${t.calendarItemId} IS NOT NULL)`,
    ),
  ],
);

// Google top 10 per query, bought once per site and market (D64): the
// same-intent check compares them, and the writer's research reuses them.
export const serpSnapshots = pgTable(
  "serp_snapshots",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    queryKey: text("query_key").notNull(),
    keyword: text("keyword").notNull(),
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    top: jsonb("top").notNull(),
    paa: jsonb("paa")
      .notNull()
      .default(sql`'[]'::jsonb`),
    fetchedAt: tstz("fetched_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("serp_snapshots_site_query_market_unique").on(
      t.siteId,
      t.queryKey,
      t.locationCode,
      t.languageCode,
    ),
  ],
);
