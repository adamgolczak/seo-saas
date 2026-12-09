// Cost ledger (SCHEMA.md §8). Written through src/lib/costs.js only.
import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, id, inCheck, tstz, usd } from "./_helpers.js";
import { customers } from "./billing.js";
import { sites } from "./sites.js";
import { briefRuns } from "./brief.js";
import { calendarItems, planRuns } from "./planning.js";
import { articles } from "./articles.js";

export const PROVIDERS = [
  "anthropic",
  "dataforseo",
  "pixabay",
  "resend",
  "polar",
  "wordpress",
  "google",
  "other",
];
export const PURPOSES = [
  "brief",
  "seeds",
  "keyword_data",
  "plan",
  "material_topics",
  "serp",
  "page_fetch",
  "summary",
  "write",
  "lint_retry",
  "revision",
  "fact_check",
  "image",
  "email",
  "billing",
  "rank_tracking",
  "search_console",
  "analytics",
  "other",
];
export const COST_SCOPES = ["customer", "shared", "internal"];
export const OUTCOMES = ["pending", "ok", "error", "timeout", "expired", "canceled", "unknown"];

export const providerBatches = pgTable(
  "provider_batches",
  {
    id: id(),
    provider: text("provider").notNull(),
    providerBatchId: text("provider_batch_id").notNull().unique(),
    status: text("status").notNull(),
    requestCount: integer("request_count").notNull(),
    createdAt: createdAt(),
    endedAt: tstz("ended_at"),
    raw: jsonb("raw"),
  },
  (t) => [inCheck("provider_batches_provider_check", t.provider, PROVIDERS)],
);

export const apiCalls = pgTable(
  "api_calls",
  {
    id: id(),
    occurredAt: tstz("occurred_at").notNull().defaultNow(),
    finishedAt: tstz("finished_at"),
    pricedAt: tstz("priced_at"),
    provider: text("provider").notNull(),
    operation: text("operation").notNull(),
    purpose: text("purpose").notNull(),
    costScope: text("cost_scope").notNull(),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "restrict" }),
    siteId: uuid("site_id").references(() => sites.id, { onDelete: "restrict" }),
    articleId: uuid("article_id").references(() => articles.id, { onDelete: "restrict" }),
    planRunId: uuid("plan_run_id").references(() => planRuns.id, { onDelete: "restrict" }),
    briefRunId: uuid("brief_run_id").references(() => briefRuns.id, { onDelete: "restrict" }),
    calendarItemId: uuid("calendar_item_id").references(() => calendarItems.id, {
      onDelete: "restrict",
    }),
    attemptNo: smallint("attempt_no").notNull().default(1),
    outcome: text("outcome").notNull().default("pending"),
    httpStatus: smallint("http_status"),
    error: text("error"),
    latencyMs: integer("latency_ms"),
    pgbossJobId: text("pgboss_job_id"),
    modelRequested: text("model_requested"),
    modelServed: text("model_served"),
    units: jsonb("units"),
    unitPrices: jsonb("unit_prices"),
    usageRaw: jsonb("usage_raw"),
    costUsd: usd("cost_usd"),
    providerReportedCost: usd("provider_reported_cost"),
    providerRequestId: text("provider_request_id"),
    providerBatchId: uuid("provider_batch_id").references(() => providerBatches.id, {
      onDelete: "restrict",
    }),
    batchCustomId: text("batch_custom_id"),
  },
  (t) => [
    unique("api_calls_batch_custom_unique").on(t.providerBatchId, t.batchCustomId),
    index("api_calls_customer_idx").on(t.customerId, t.occurredAt),
    index("api_calls_site_idx").on(t.siteId, t.occurredAt),
    index("api_calls_provider_idx").on(t.provider, t.occurredAt),
    index("api_calls_provider_request_idx").on(t.providerRequestId),
    index("api_calls_open_outcome_idx")
      .on(t.outcome)
      .where(sql`outcome IN ('pending', 'unknown')`),
    inCheck("api_calls_provider_check", t.provider, PROVIDERS),
    inCheck("api_calls_purpose_check", t.purpose, PURPOSES),
    inCheck("api_calls_cost_scope_check", t.costScope, COST_SCOPES),
    inCheck("api_calls_outcome_check", t.outcome, OUTCOMES),
    check(
      "api_calls_customer_scope_check",
      sql`(${t.costScope} = 'customer') = (${t.customerId} IS NOT NULL)`,
    ),
  ],
);

export const priceBook = pgTable(
  "price_book",
  {
    provider: text("provider").notNull(),
    item: text("item").notNull(),
    unit: text("unit").notNull(),
    usdPerUnit: numeric("usd_per_unit", { precision: 20, scale: 12 }).notNull(),
    validFrom: date("valid_from").notNull(),
    sourceUrl: text("source_url").notNull(),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.item, t.unit, t.validFrom] }),
    inCheck("price_book_provider_check", t.provider, PROVIDERS),
  ],
);
