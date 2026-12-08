// Site brief lifecycle (SCHEMA.md §4, M3):
//
//   startBriefRun(full)  → `brief-crawl` job → crawlSite() → `brief-generate`
//   startBriefRun(field) → `brief-generate` (reuses the latest crawl)
//   brief-generate       → site-brief-builder (Haiku) → merge → new version
//
// Every version is built the same way: content, then the customer's fields
// applied last (they always win), then app-owned parts (guidelines, presets).
// Customer saves are per field and re-merge onto the latest version, so an
// AI run finishing in between never loses what the customer typed (R22).
import { and, asc, desc, eq, getTableColumns, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../../db/index.js";
import {
  auditLog,
  briefCustomerFields,
  briefRuns,
  briefVersions,
  siteAuthors,
  sites,
  wpPosts,
  wpUsers,
} from "../../db/schema/index.js";
import { sendJob } from "../../jobs/producer.js";
import { enqueueCommand } from "../plugin/outbox.js";
import { requestWakeup } from "../plugin/nudge.js";
import { QUEUES } from "../../jobs/queues.js";
import { MODELS, runSkill } from "../ai/claude.js";
import { crawlSite } from "../crawl/site.js";
import { FIELD_BY_PATH, SETTINGS_FIELDS, valueSchema } from "./fields.js";
import {
  applyCustomerFields,
  briefForModel,
  getPath,
  mergeFieldRun,
  normalizeAiBrief,
  renderAppOwned,
  stripDrafts,
} from "./merge.js";
import { applyDetectedPresets, presetFlagsFromSite } from "./presets.js";
import { requestTopUp } from "../planning/topup.js";
import { logEvent } from "../events.js";
import { normalizeEmail } from "../team.js";

export const ACTIVE_STATUSES = ["queued", "crawling", "running"];

// Newest post titles per WordPress user sent to the brief builder.
const POSTS_PER_AUTHOR = 10;

// Site findings the crawl checks itself (sitemap, schema.org, noindex).
const MEASURED_BY_APP =
  /sitemap|map[aey] (strony|witryny)|dan(e|ych) strukturaln|schema|json-ld|noindex/i;

export class BriefError extends Error {
  constructor(code, message = code) {
    super(message);
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// Reads

export async function getLatestVersion(siteId, db = getDb()) {
  const [v] = await db
    .select()
    .from(briefVersions)
    .where(eq(briefVersions.siteId, siteId))
    .orderBy(desc(briefVersions.versionNo))
    .limit(1);
  return v ?? null;
}

export async function getLatestRun(siteId, db = getDb()) {
  const [r] = await db
    .select()
    .from(briefRuns)
    .where(eq(briefRuns.siteId, siteId))
    .orderBy(desc(briefRuns.createdAt))
    .limit(1);
  return r ?? null;
}

export async function getActiveRun(siteId, db = getDb()) {
  const [r] = await db
    .select()
    .from(briefRuns)
    .where(and(eq(briefRuns.siteId, siteId), inArray(briefRuns.status, ACTIVE_STATUSES)))
    .limit(1);
  return r ?? null;
}

/** The latest finished full run (its crawl feeds field runs). */
async function latestCrawl(siteId, db) {
  const [r] = await db
    .select({ id: briefRuns.id, crawl: briefRuns.crawl })
    .from(briefRuns)
    .where(
      and(
        eq(briefRuns.siteId, siteId),
        eq(briefRuns.request, "full"),
        eq(briefRuns.status, "done"),
        sql`${briefRuns.crawl} IS NOT NULL`,
      ),
    )
    .orderBy(desc(briefRuns.createdAt))
    .limit(1);
  return r ?? null;
}

export async function listCustomerFields(siteId, db = getDb()) {
  return db
    .select({ jsonPath: briefCustomerFields.jsonPath, value: briefCustomerFields.value })
    .from(briefCustomerFields)
    .where(eq(briefCustomerFields.siteId, siteId))
    .orderBy(asc(briefCustomerFields.jsonPath));
}

/** Authors with their current WordPress bio (`wpBio`, from the sync). */
export async function listSiteAuthors(siteId, db = getDb()) {
  return db
    .select({ ...getTableColumns(siteAuthors), wpBio: wpUsers.bio })
    .from(siteAuthors)
    .leftJoin(
      wpUsers,
      and(eq(wpUsers.siteId, siteAuthors.siteId), eq(wpUsers.wpUserId, siteAuthors.wpUserId)),
    )
    .where(eq(siteAuthors.siteId, siteId))
    .orderBy(desc(siteAuthors.isDefault), asc(siteAuthors.name));
}

/**
 * Synced WordPress users that aren't authors yet (for "Dodaj autora"). The
 * plugin only syncs users who can write posts (`edit_posts`), so custom
 * roles such as WooCommerce's shop manager are included.
 */
export async function listAuthorCandidates(siteId, db = getDb()) {
  return db
    .select({ wpUserId: wpUsers.wpUserId, displayName: wpUsers.displayName, roles: wpUsers.roles })
    .from(wpUsers)
    .where(
      and(
        eq(wpUsers.siteId, siteId),
        isNull(wpUsers.removedAt),
        sql`NOT EXISTS (SELECT 1 FROM site_authors a WHERE a.site_id = ${wpUsers.siteId} AND a.wp_user_id = ${wpUsers.wpUserId})`,
      ),
    )
    .orderBy(asc(wpUsers.displayName));
}

/** Authors in the brief's shape, rendered from `site_authors` (app-owned). */
export function renderAuthors(rows) {
  return rows
    .filter((a) => a.active && a.wpUserId)
    .map((a) => ({
      wp_user_id: a.wpUserId,
      name: a.name,
      role: a.roleText,
      expertise: {
        value: a.expertise,
        source:
          a.expertiseSource === "customer"
            ? "customer"
            : a.expertise.length
              ? "inferred"
              : "missing",
        confidence: a.expertiseSource === "customer" ? "high" : "medium",
      },
      style_notes: {
        value: a.styleNotes,
        source: a.styleSource === "customer" ? "customer" : a.styleNotes ? "inferred" : "missing",
        confidence: a.styleSource === "customer" ? "high" : "medium",
      },
      is_default: a.isDefault,
    }));
}

/**
 * The brief a skill receives: the active (approved) version with app-owned
 * parts rendered over it (authors, guidelines, preset flags, approval
 * settings from the site row). `latest`: the newest version instead, for
 * the brief builder's own `existing_brief` (approval settings left as stored).
 */
export async function renderBrief(siteId, { latest = false, versionId = null } = {}, db = getDb()) {
  const [site] = await db.select().from(sites).where(eq(sites.id, siteId));
  if (!site) return null;
  let version = null;
  // `versionId`: a frozen version (an article's `brief_version_id`).
  const wanted = versionId ?? (!latest ? site.activeBriefVersionId : null);
  if (wanted) {
    [version] = await db
      .select()
      .from(briefVersions)
      .where(and(eq(briefVersions.id, wanted), eq(briefVersions.siteId, siteId)));
  } else {
    version = await getLatestVersion(siteId, db);
  }
  if (!version) return null;
  const out = renderAppOwned(stripDrafts(version.content), {
    guidelines: site.guidelines,
    presetFlags: presetFlagsFromSite(site),
  });
  out.authors = renderAuthors(await listSiteAuthors(siteId, db));
  if (!latest) {
    // What the scheduler really uses (set on approval, editable later).
    out.publishing = {
      ...out.publishing,
      approval: { value: site.approvalMode, source: "customer", confidence: "high" },
      auto_after_days: { value: site.autoAfterDays, source: "customer", confidence: "high" },
    };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Starting runs

/**
 * Start a run. `request` is "full" or "field:<path>" (a registry path or
 * "authors"). Returns { run, existing } (existing = a run was already going).
 * A field run on a field the customer set first removes their value: the
 * customer asked the AI to redo it.
 */
export async function startBriefRun({ siteId, request = "full", userId = null }, db = getDb()) {
  const path = request.startsWith("field:") ? request.slice(6) : null;
  if (request !== "full" && !(path && (FIELD_BY_PATH.has(path) || path === "authors"))) {
    throw new BriefError("bad_request");
  }
  return db.transaction(async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId)).for("update");
    if (!site || site.archivedAt) throw new BriefError("no_site");
    const active = await getActiveRun(siteId, tx);
    if (active) return { run: active, existing: true };

    if (path) {
      if (!(await latestCrawl(siteId, tx))) throw new BriefError("no_crawl");
      if (!(await getLatestVersion(siteId, tx))) throw new BriefError("no_brief");
      const removed = await tx
        .delete(briefCustomerFields)
        .where(and(eq(briefCustomerFields.siteId, siteId), eq(briefCustomerFields.jsonPath, path)))
        .returning();
      if (removed.length) {
        await tx.insert(auditLog).values({
          actorKind: userId ? "user" : "system",
          actorUserId: userId,
          customerId: site.customerId,
          siteId,
          action: "brief.customer_field_reset",
          data: { path, before: removed[0].value },
        });
      }
    }

    const [run] = await tx
      .insert(briefRuns)
      .values({ siteId, request, status: "queued", requestedBy: userId })
      .returning();
    await sendJob(
      path ? QUEUES.BRIEF_GENERATE : QUEUES.BRIEF_CRAWL,
      { runId: run.id },
      { singletonKey: run.id },
      tx,
    );
    return { run, existing: false };
  });
}

/**
 * After the plugin's first full sync (D45): start onboarding when the site
 * has never had a brief run.
 */
export async function maybeStartOnboarding(siteId, db = getDb()) {
  const [any] = await db
    .select({ id: briefRuns.id })
    .from(briefRuns)
    .where(eq(briefRuns.siteId, siteId))
    .limit(1);
  if (any) return null;
  try {
    return await startBriefRun({ siteId }, db);
  } catch (err) {
    // Two sync pages finishing at once: the partial unique index lets only one in.
    if (
      err?.cause?.constraint === "brief_runs_one_active" ||
      /brief_runs_one_active/.test(err?.message)
    ) {
      return null;
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Job steps

async function loadRun(runId, db) {
  const [row] = await db
    .select({ run: briefRuns, site: sites })
    .from(briefRuns)
    .innerJoin(sites, eq(sites.id, briefRuns.siteId))
    .where(eq(briefRuns.id, runId));
  return row ?? null;
}

export async function failRun(runId, error, db = getDb()) {
  await db
    .update(briefRuns)
    .set({ status: "failed", error: String(error).slice(0, 2000), finishedAt: new Date() })
    .where(and(eq(briefRuns.id, runId), inArray(briefRuns.status, ACTIVE_STATUSES)));
}

/** `brief-crawl` job: read the site, then queue the AI step. */
export async function runCrawl(runId, { pgbossJobId, request, db = getDb() } = {}) {
  const row = await loadRun(runId, db);
  if (!row || !ACTIVE_STATUSES.includes(row.run.status)) return { skipped: true };
  const { run, site } = row;
  await db
    .update(briefRuns)
    .set({ status: "crawling", error: null })
    .where(eq(briefRuns.id, runId));
  const crawl = await crawlSite({
    homeUrl: site.url,
    siteId: site.id,
    site,
    meta: { customerId: site.customerId, siteId: site.id, briefRunId: run.id, pgbossJobId },
    db,
    request,
  });
  await db.transaction(async (tx) => {
    await tx.update(briefRuns).set({ crawl, status: "queued" }).where(eq(briefRuns.id, runId));
    await sendJob(QUEUES.BRIEF_GENERATE, { runId }, { singletonKey: runId }, tx);
  });
  return { pages: crawl.pages.length, chars: crawl.chars };
}

/** The input JSON for site-brief-builder (SKILL.md "Input you receive"). */
async function buildInput(run, site, db) {
  const crawl = run.request === "full" ? run.crawl : (await latestCrawl(site.id, db))?.crawl;
  if (!crawl) throw new BriefError("no_crawl");
  const users = await db
    .select()
    .from(wpUsers)
    .where(and(eq(wpUsers.siteId, site.id), isNull(wpUsers.removedAt)))
    .orderBy(asc(wpUsers.wpUserId));
  // What each user has written (plugin 0.1.2+ sends post authors): the
  // skill infers expertise from "the posts they wrote" (SKILL.md step 6),
  // which page text alone shows only when the theme prints bylines.
  const written = await db
    .select({ author: wpPosts.authorWpUserId, title: wpPosts.title })
    .from(wpPosts)
    .where(
      and(
        eq(wpPosts.siteId, site.id),
        eq(wpPosts.postType, "post"),
        eq(wpPosts.wpStatus, "publish"),
        isNull(wpPosts.removedAt),
        sql`${wpPosts.authorWpUserId} IS NOT NULL`,
      ),
    )
    .orderBy(desc(wpPosts.modifiedGmt))
    .limit(500);
  const postsBy = new Map();
  for (const p of written) {
    const list = postsBy.get(p.author) ?? [];
    if (list.length < POSTS_PER_AUTHOR && p.title) list.push(p.title);
    postsBy.set(p.author, list);
  }
  const existing = await renderBrief(site.id, { latest: true }, db);
  const customerRows = await listCustomerFields(site.id, db);
  return {
    site_url: site.url,
    site_language: site.language ?? "pl",
    pages: crawl.pages.map((p) => ({ url: p.url, title: p.title, type: p.type, text: p.text })),
    wp_users: users.map((u) => ({
      id: u.wpUserId,
      display_name: u.displayName,
      role: u.roles.join(", "),
      bio: u.bio ?? "",
      posts: postsBy.get(u.wpUserId) ?? [], // titles of their newest posts
    })),
    existing_brief: briefForModel(existing),
    customer_answers: Object.fromEntries(customerRows.map((r) => [r.jsonPath, r.value])),
    request: run.request,
  };
}

/** Create the next version inside a transaction (site row already locked). */
async function insertVersion(
  tx,
  siteId,
  { origin, content, briefRunId = null, status, userId = null },
) {
  const latest = await getLatestVersion(siteId, tx);
  const [v] = await tx
    .insert(briefVersions)
    .values({
      siteId,
      versionNo: (latest?.versionNo ?? 0) + 1,
      origin,
      briefRunId,
      parentVersionId: latest?.id ?? null,
      content,
      status,
      createdBy: userId,
      approvedAt: status === "approved" ? new Date() : null,
      approvedBy: status === "approved" ? userId : null,
    })
    .returning();
  if (status === "approved") await activate(tx, siteId, v);
  return v;
}

/** Brief fields Ustawienia owns once the profile is approved. */
export { SETTINGS_FIELDS };

/** Make `version` the active brief: supersede the old one, copy settings to the site. */
async function activate(tx, siteId, version) {
  await tx
    .update(briefVersions)
    .set({ status: "superseded" })
    .where(
      and(
        eq(briefVersions.siteId, siteId),
        eq(briefVersions.status, "approved"),
        sql`${briefVersions.id} <> ${version.id}`,
      ),
    );
  const changes = { activeBriefVersionId: version.id };
  const [site] = await tx
    .select({ status: sites.status, activeBriefVersionId: sites.activeBriefVersionId })
    .from(sites)
    .where(eq(sites.id, siteId));
  // Approval mode and window come from the profile only on the first
  // approval (no calendar yet); after that Ustawienia owns them, so a new
  // profile run never changes them behind the customer's back.
  if (!site?.activeBriefVersionId) {
    const own = new Map((await listCustomerFields(siteId, tx)).map((f) => [f.jsonPath, f.value]));
    const pick = (path) => (own.has(path) ? own.get(path) : getPath(version.content, path)?.value);
    const approval = pick("publishing.approval");
    const days = pick("publishing.auto_after_days");
    if (approval === "auto_after_days" || approval === "always_manual")
      changes.approvalMode = approval;
    if (Number.isInteger(days) && days >= 1 && days <= 7) changes.autoAfterDays = days;
  }
  if (site?.status === "onboarding") changes.status = "active";
  await tx.update(sites).set(changes).where(eq(sites.id, siteId));
}

/**
 * Upsert `site_authors` from the model's authors. Only synced WordPress
 * users (the plugin sends just those who can write posts, `edit_posts`,
 * whatever their role is called); expertise and style are only written while
 * still AI-owned; the default author is only set when the site has none.
 */
export async function applyAiAuthors(tx, siteId, authors) {
  const users = await tx
    .select()
    .from(wpUsers)
    .where(and(eq(wpUsers.siteId, siteId), isNull(wpUsers.removedAt)));
  const byId = new Map(users.map((u) => [u.wpUserId, u]));
  const existing = new Map((await listSiteAuthors(siteId, tx)).map((a) => [a.wpUserId, a]));
  let suggestedDefault = null;
  for (const a of authors ?? []) {
    const user = byId.get(a.wp_user_id);
    if (!user) continue;
    const expertise = Array.isArray(a.expertise?.value) ? a.expertise.value : [];
    const style = typeof a.style_notes?.value === "string" ? a.style_notes.value : null;
    const row = existing.get(a.wp_user_id);
    if (!row) {
      await tx.insert(siteAuthors).values({
        siteId,
        wpUserId: a.wp_user_id,
        name: user.displayName,
        roleText: a.role ?? null,
        expertise,
        styleNotes: style,
      });
    } else {
      const set = { name: user.displayName, updatedAt: new Date() };
      if (!row.roleText && a.role) set.roleText = a.role;
      if (row.expertiseSource === "ai") set.expertise = expertise;
      if (row.styleSource === "ai") set.styleNotes = style;
      await tx.update(siteAuthors).set(set).where(eq(siteAuthors.id, row.id));
    }
    if (a.is_default) suggestedDefault ??= a.wp_user_id;
  }
  const rows = await listSiteAuthors(siteId, tx);
  if (!rows.some((r) => r.isDefault)) {
    const active = rows.filter((r) => r.active && r.wpUserId);
    const pick =
      active.find((r) => r.wpUserId === suggestedDefault) ??
      (active.length === 1 ? active[0] : null);
    if (pick)
      await tx.update(siteAuthors).set({ isDefault: true }).where(eq(siteAuthors.id, pick.id));
  }
}

/** `brief-generate` job: call the model and store the merged version. */
export async function runGenerate(runId, { pgbossJobId, sdk, db = getDb() } = {}) {
  const row = await loadRun(runId, db);
  if (!row || !ACTIVE_STATUSES.includes(row.run.status)) return { skipped: true };
  const { run, site } = row;
  const input = await buildInput(run, site, db);
  await db
    .update(briefRuns)
    .set({ status: "running", input, model: MODELS.brief, error: null })
    .where(eq(briefRuns.id, runId));

  const { json, apiCallId } = await runSkill({
    skill: "site-brief-builder",
    input,
    model: MODELS.brief,
    sdk,
    meta: {
      purpose: "brief",
      customerId: site.customerId,
      siteId: site.id,
      briefRunId: run.id,
      pgbossJobId,
    },
  });

  const ai = normalizeAiBrief(json, { siteUrl: site.url, language: site.language });
  const path = run.request.startsWith("field:") ? run.request.slice(6) : null;

  return db.transaction(async (tx) => {
    const [locked] = await tx.select().from(sites).where(eq(sites.id, site.id)).for("update");
    const latest = await getLatestVersion(site.id, tx);
    let content;
    if (path && latest) {
      content = mergeFieldRun(latest.content, ai, path);
    } else {
      content = ai;
      // Technical findings the crawl measured itself (codes, shown via i18n)
      // replace the model's remarks on the sitemap and structured data: it
      // only sees page text, so it can't judge those (seen in the first
      // real run: "sitemap not checked, not in the input").
      content.site_findings = [
        ...(run.crawl?.findings ?? []),
        ...content.site_findings.filter((f) => !MEASURED_BY_APP.test(f.finding)),
      ];
    }
    content = applyCustomerFields(content, await listCustomerFields(site.id, tx));
    const updatedSite = await applyDetectedPresets(tx, locked, content, { briefRunId: run.id });
    content = renderAppOwned(content, {
      guidelines: updatedSite.guidelines,
      presetFlags: presetFlagsFromSite(updatedSite),
    });
    if (!path || path === "authors") await applyAiAuthors(tx, site.id, ai.authors);

    const version = await insertVersion(tx, site.id, {
      origin: path ? "ai_field" : "ai_full",
      content,
      briefRunId: run.id,
      status: "draft",
    });
    await tx
      .update(briefRuns)
      .set({ status: "done", output: json, apiCallId, finishedAt: new Date() })
      .where(eq(briefRuns.id, runId));
    if (!path)
      await logEvent(tx, {
        siteId: site.id,
        code: "brief_ready",
        params: { versionNo: version.versionNo },
      });
    return { versionId: version.id, versionNo: version.versionNo };
  });
}

// ---------------------------------------------------------------------------
// Customer actions

/**
 * Save one field the customer edited. Validates against the registry,
 * stores it in `brief_customer_fields` and writes a new version from the
 * latest one. If the latest version is approved, the new one is too (the
 * customer's own edit needs no approval); a draft stays a draft.
 */
export async function saveCustomerField({ siteId, path, value, userId }, db = getDb()) {
  const field = FIELD_BY_PATH.get(path);
  if (!field) throw new BriefError("bad_field");
  const parsed = valueSchema(field).safeParse(value);
  if (!parsed.success) throw new BriefError("invalid_value");
  return db.transaction(async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId)).for("update");
    if (!site || site.archivedAt) throw new BriefError("no_site");
    // After the first approval these are edited in Ustawienia (`activate`).
    if (site.activeBriefVersionId && SETTINGS_FIELDS.includes(path)) {
      throw new BriefError("bad_field");
    }
    const latest = await getLatestVersion(siteId, tx);
    if (!latest) throw new BriefError("no_brief");
    const [before] = await tx
      .select()
      .from(briefCustomerFields)
      .where(and(eq(briefCustomerFields.siteId, siteId), eq(briefCustomerFields.jsonPath, path)));
    await tx
      .insert(briefCustomerFields)
      .values({ siteId, jsonPath: path, value: parsed.data, setBy: userId, setAt: new Date() })
      .onConflictDoUpdate({
        target: [briefCustomerFields.siteId, briefCustomerFields.jsonPath],
        set: { value: parsed.data, setBy: userId, setAt: new Date() },
      });
    const content = renderAppOwned(
      applyCustomerFields(latest.content, await listCustomerFields(siteId, tx)),
      {
        guidelines: site.guidelines,
        presetFlags: presetFlagsFromSite(site),
      },
    );
    const version = await insertVersion(tx, siteId, {
      origin: "customer_edit",
      content,
      status: latest.status === "approved" ? "approved" : "draft",
      userId,
    });
    await tx.insert(auditLog).values({
      actorKind: "user",
      actorUserId: userId,
      customerId: site.customerId,
      siteId,
      action: "brief.field_saved",
      data: {
        path,
        before: before?.value ?? getPath(latest.content, path)?.value ?? null,
        after: parsed.data,
        version_no: version.versionNo,
      },
    });
    return version;
  });
}

/** Approve the latest version (the one the customer was looking at). */
export async function approveVersion({ siteId, versionId, userId }, db = getDb()) {
  return db.transaction(async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId)).for("update");
    if (!site || site.archivedAt) throw new BriefError("no_site");
    const latest = await getLatestVersion(siteId, tx);
    if (!latest || latest.id !== versionId) throw new BriefError("stale");
    if (latest.status === "approved") return latest;
    const [v] = await tx
      .update(briefVersions)
      .set({ status: "approved", approvedAt: new Date(), approvedBy: userId })
      .where(eq(briefVersions.id, versionId))
      .returning();
    await activate(tx, siteId, v);
    await tx.insert(auditLog).values({
      actorKind: "user",
      actorUserId: userId,
      customerId: site.customerId,
      siteId,
      action: "brief.approved",
      data: { version_no: v.versionNo },
    });
    // First approval starts keyword planning (M4); later ones top up too,
    // which only fills slots that are free.
    await requestTopUp(siteId, site.activeBriefVersionId ? "brief_changed" : "initial", tx);
    return v;
  });
}

/**
 * Site-wide guidelines (D19): customer-only. The AI may draft them (D57),
 * but only text the customer saves here reaches a skill.
 */
export async function saveGuidelines({ siteId, text, userId }, db = getDb()) {
  const value = typeof text === "string" && text.trim() ? text.trim().slice(0, 5000) : null;
  await db.transaction(async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId)).for("update");
    if (!site) throw new BriefError("no_site");
    await tx
      .update(sites)
      .set({ guidelines: value, guidelinesUpdatedAt: new Date(), guidelinesUpdatedBy: userId })
      .where(eq(sites.id, siteId));
    await tx.insert(auditLog).values({
      actorKind: "user",
      actorUserId: userId,
      customerId: site.customerId,
      siteId,
      action: "site.guidelines_saved",
      data: { before: site.guidelines, after: value },
    });
  });
  return value;
}

// ---------------------------------------------------------------------------
// Authors screen

async function ownAuthor(tx, siteId, authorId) {
  const [a] = await tx
    .select()
    .from(siteAuthors)
    .where(and(eq(siteAuthors.id, authorId), eq(siteAuthors.siteId, siteId)))
    .for("update");
  if (!a) throw new BriefError("no_author");
  return a;
}

const BIO_MAX = 2000;
const cleanBio = (bio) => (bio?.trim() ? bio.trim().slice(0, BIO_MAX) : null);

/**
 * Customer edits an author: expertise and style become customer-owned. A
 * changed `bio` is sent to WordPress (Biographical Info, D47). The screen
 * shows the bio of the synced WordPress user, so that row is updated right
 * away; the plugin's ack (or the next sync) confirms it.
 */
export async function updateAuthor(
  { siteId, authorId, expertise, styleNotes, roleText, active, bio },
  db = getDb(),
) {
  let wake = false;
  const row = await db.transaction(async (tx) => {
    const a = await ownAuthor(tx, siteId, authorId);
    const set = { updatedAt: new Date() };
    if (expertise !== undefined) {
      set.expertise = expertise
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, 20)
        .map((x) => x.slice(0, 200));
      set.expertiseSource = "customer";
    }
    if (styleNotes !== undefined) {
      set.styleNotes = styleNotes?.trim() ? styleNotes.trim().slice(0, 2000) : null;
      set.styleSource = "customer";
    }
    if (roleText !== undefined)
      set.roleText = roleText?.trim() ? roleText.trim().slice(0, 250) : null;
    if (active !== undefined) {
      if (active && !a.wpUserId) throw new BriefError("not_linked");
      set.active = active;
      if (!active) set.isDefault = false;
    }
    if (bio !== undefined && a.wpUserId) {
      const [user] = await tx
        .select({ bio: wpUsers.bio })
        .from(wpUsers)
        .where(and(eq(wpUsers.siteId, siteId), eq(wpUsers.wpUserId, a.wpUserId)));
      const next = cleanBio(bio);
      if ((user?.bio || null) !== next) {
        await enqueueCommand(tx, {
          siteId,
          kind: "upsert_author",
          payload: { ref: a.id, wp_user_id: a.wpUserId, bio: next ?? "" },
        });
        await tx
          .update(wpUsers)
          .set({ bio: next })
          .where(and(eq(wpUsers.siteId, siteId), eq(wpUsers.wpUserId, a.wpUserId)));
        set.wpError = null;
        wake = true;
      }
    }
    const [updated] = await tx
      .update(siteAuthors)
      .set(set)
      .where(eq(siteAuthors.id, a.id))
      .returning();
    return updated;
  });
  if (wake) await requestWakeup(siteId, "author");
  return row;
}

const newAuthorSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z
    .string()
    .trim()
    .max(254)
    .transform((v) => v || null)
    .pipe(z.email().nullable()),
  roleText: z.string().trim().max(250).optional(),
  expertise: z.array(z.string().trim().max(200)).max(20).optional(),
  bio: z
    .string()
    .max(BIO_MAX * 2)
    .optional(),
  reviewEmail: z
    .string()
    .trim()
    .max(254)
    .transform((v) => v || null)
    .pipe(z.email().nullable()),
  reviewCanApprove: z.boolean().optional(),
  consentRequired: z.boolean().optional(),
});

/**
 * The "Dodaj nowego autora" form's e-mail fields, by plan. Pro (review
 * links): the e-mail is for review links and reaches the WordPress account
 * only with "Może logować się do WordPressa" (the Author role can publish
 * in WordPress); Starter: it is the WordPress login's, as before (D47).
 */
export function newAuthorEmails(
  { email, wpLogin = false, canApprove = false, consentRequired = false },
  reviewLinks,
) {
  const typed = String(email ?? "").trim();
  if (!reviewLinks) return { email: typed };
  if (wpLogin && !typed) throw new BriefError("login_needs_email");
  // D145: the app sends the consent link itself, so it needs the address.
  if (consentRequired && !typed) throw new BriefError("consent_needs_email");
  return {
    email: wpLogin ? typed : "",
    reviewEmail: typed,
    reviewCanApprove: Boolean(canApprove || consentRequired),
    consentRequired: Boolean(consentRequired),
  };
}

/**
 * Add a new author: the plugin creates their WordPress account with the
 * Author role on its next check-in (D47). `email` is the WordPress account's
 * (optional: without one WordPress gets an address that can't receive mail)
 * and is never kept by the app after the plugin's answer. `reviewEmail` and
 * `reviewCanApprove` are the review link settings (D126, Pro; the caller
 * checks the plan), kept on the author. The bio is the customer's own text.
 */
export async function createAuthor({ siteId, userId = null, ...input }, db = getDb()) {
  const parsed = newAuthorSchema.safeParse({
    ...input,
    email: input.email ?? "",
    reviewEmail: input.reviewEmail ?? "",
  });
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    throw new BriefError(
      field === "email" || field === "reviewEmail"
        ? "bad_email"
        : field === "name"
          ? "bad_name"
          : "invalid_value",
    );
  }
  const v = parsed.data;
  const author = await db.transaction(async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId)).for("update");
    if (!site || site.archivedAt) throw new BriefError("no_site");
    if (site.connectionStatus !== "connected" && site.connectionStatus !== "stale") {
      throw new BriefError("connectFirst");
    }
    const [row] = await tx
      .insert(siteAuthors)
      .values({
        siteId,
        wpUserId: null,
        wpState: "creating",
        name: v.name,
        roleText: v.roleText || null,
        expertise: (v.expertise ?? []).filter(Boolean),
        expertiseSource: "customer",
        styleSource: "customer",
        reviewEmail: v.reviewEmail ? normalizeEmail(v.reviewEmail) : null,
        reviewCanApprove: Boolean(v.reviewCanApprove || v.consentRequired),
        consentRequired: Boolean(v.consentRequired && v.reviewEmail),
      })
      .returning();
    await enqueueCommand(tx, {
      siteId,
      kind: "upsert_author",
      payload: { ref: row.id, display_name: v.name, email: v.email, bio: cleanBio(v.bio) ?? "" },
    });
    await tx.insert(auditLog).values({
      actorKind: userId ? "user" : "system",
      actorUserId: userId,
      customerId: site.customerId,
      siteId,
      action: "author.create_requested",
      data: {
        author_id: row.id,
        name: v.name,
        with_email: Boolean(v.email),
        review_email: Boolean(v.reviewEmail),
        can_approve: Boolean(v.reviewCanApprove),
        consent_required: Boolean(v.consentRequired && v.reviewEmail),
      },
    });
    return row;
  });
  await requestWakeup(siteId, "author");
  return author;
}

/** Remove an author whose WordPress account couldn't be created. */
export async function removeFailedAuthor({ siteId, authorId }, db = getDb()) {
  const deleted = await db
    .delete(siteAuthors)
    .where(
      and(
        eq(siteAuthors.id, authorId),
        eq(siteAuthors.siteId, siteId),
        eq(siteAuthors.wpState, "failed"),
      ),
    )
    .returning({ id: siteAuthors.id });
  if (!deleted.length) throw new BriefError("no_author");
}

export async function setDefaultAuthor({ siteId, authorId }, db = getDb()) {
  return db.transaction(async (tx) => {
    const a = await ownAuthor(tx, siteId, authorId);
    if (!a.wpUserId) throw new BriefError("not_linked");
    if (!a.active) throw new BriefError("inactive_author");
    await tx
      .update(siteAuthors)
      .set({ isDefault: false })
      .where(and(eq(siteAuthors.siteId, siteId), eq(siteAuthors.isDefault, true)));
    await tx.update(siteAuthors).set({ isDefault: true }).where(eq(siteAuthors.id, a.id));
  });
}

/** Add a WordPress user as an author by hand (one the AI skipped). */
export async function addAuthor({ siteId, wpUserId }, db = getDb()) {
  const [user] = await db
    .select()
    .from(wpUsers)
    .where(
      and(eq(wpUsers.siteId, siteId), eq(wpUsers.wpUserId, wpUserId), isNull(wpUsers.removedAt)),
    );
  if (!user) throw new BriefError("bad_user");
  const [row] = await db
    .insert(siteAuthors)
    .values({
      siteId,
      wpUserId,
      name: user.displayName,
      expertiseSource: "customer",
      styleSource: "customer",
    })
    .onConflictDoNothing()
    .returning();
  return row ?? null;
}
