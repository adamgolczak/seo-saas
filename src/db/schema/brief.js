// Site brief (SCHEMA.md §4).
import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, id, inCheck, tstz, updatedAt } from "./_helpers.js";
import { authUsers } from "./auth.js";
import { sites } from "./sites.js";
import { apiCalls } from "./costs.js";

export const briefRuns = pgTable(
  "brief_runs",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    request: text("request").notNull(),
    status: text("status").notNull().default("queued"),
    // What the crawl read (pages, technical findings, skipped URLs). Field
    // runs reuse the latest full run's pages instead of crawling again.
    crawl: jsonb("crawl"),
    input: jsonb("input"),
    output: jsonb("output"),
    model: text("model"),
    apiCallId: uuid("api_call_id").references(() => apiCalls.id, { onDelete: "restrict" }),
    error: text("error"),
    requestedBy: text("requested_by").references(() => authUsers.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    // Last progress (every status change bumps it): the "taking longer"
    // line and the stuck-run sweep (docs/ux-plan.md section 4) read it.
    updatedAt: updatedAt(),
    // Set when the stuck-run sweep re-queued the run (it does that once,
    // then marks the run failed).
    sweptAt: tstz("swept_at"),
    finishedAt: tstz("finished_at"),
  },
  (t) => [
    index("brief_runs_site_idx").on(t.siteId, t.createdAt),
    // One run at a time per site: a second click joins the running one.
    uniqueIndex("brief_runs_one_active")
      .on(t.siteId)
      .where(sql`status IN ('queued', 'crawling', 'running')`),
    check("brief_runs_request_check", sql`${t.request} = 'full' OR ${t.request} LIKE 'field:%'`),
    inCheck("brief_runs_status_check", t.status, [
      "queued",
      "crawling",
      "running",
      "done",
      "failed",
    ]),
  ],
);

export const briefVersions = pgTable(
  "brief_versions",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    versionNo: integer("version_no").notNull(),
    origin: text("origin").notNull(),
    briefRunId: uuid("brief_run_id").references(() => briefRuns.id, { onDelete: "restrict" }),
    parentVersionId: uuid("parent_version_id").references(() => briefVersions.id, {
      onDelete: "restrict",
    }),
    content: jsonb("content").notNull(),
    status: text("status").notNull().default("draft"),
    createdBy: text("created_by").references(() => authUsers.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    approvedAt: tstz("approved_at"),
    approvedBy: text("approved_by").references(() => authUsers.id, { onDelete: "set null" }),
  },
  (t) => [
    unique("brief_versions_site_version_unique").on(t.siteId, t.versionNo),
    uniqueIndex("brief_versions_brief_run_unique")
      .on(t.briefRunId)
      .where(sql`brief_run_id IS NOT NULL`),
    inCheck("brief_versions_origin_check", t.origin, ["ai_full", "ai_field", "customer_edit"]),
    inCheck("brief_versions_status_check", t.status, ["draft", "approved", "superseded"]),
  ],
);

export const briefCustomerFields = pgTable(
  "brief_customer_fields",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    jsonPath: text("json_path").notNull(),
    value: jsonb("value").notNull(),
    setBy: text("set_by").references(() => authUsers.id, { onDelete: "set null" }),
    setAt: tstz("set_at").notNull().defaultNow(),
  },
  (t) => [unique("brief_customer_fields_site_path_unique").on(t.siteId, t.jsonPath)],
);
