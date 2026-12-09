// `email-send` job: one transactional email through Resend (D1).
// Idempotent: an `email_log` row per (customer, user, kind, key) exists
// before sending, its id is Resend's idempotency key, and a `sent` row is
// never sent again. Two ways in: auth e-mails (verification, password reset)
// create their row here; notification e-mails (src/lib/notify/) create it
// in the transaction that queues the job and pass `emailLogId`.
// Without RESEND_API_KEY outside production, the email is written to the
// worker log instead (local development).
import { createTranslator } from "next-intl";
import { Resend } from "resend";
import { and, asc, eq } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { authUsers, customerInvitations, emailLog, reviewLinks } from "../../db/schema/index.js";
import { getConfig } from "../../lib/config.js";
import { withApiCall } from "../../lib/costs.js";
import { getCustomerIdForUser } from "../../lib/customers.js";
import messages from "../../../messages/pl.json" with { type: "json" };

// kind (stored in email_log, sent as a Resend tag) → `Emails.<namespace>`.
export const EMAIL_KINDS = {
  verify_email: "VerifyEmail",
  reset_password: "ResetPassword",
  // Customer notifications (D111 to D114)
  brief_ready: "BriefReady",
  article_ready: "ArticleReady",
  article_ready_auto: "ArticleReadyAuto",
  revision_done: "RevisionDone",
  revision_failed: "RevisionFailed",
  article_published: "ArticlePublished",
  article_tk_waiting: "ArticleTkWaiting",
  article_wp_held: "ArticleWpHeld",
  slot_needs_topic: "SlotNeedsTopic",
  article_index_problem: "ArticleIndexProblem",
  publish_stuck: "PublishStuck",
  site_offline: "SiteOffline",
  site_online: "SiteOnline",
  material_ready: "MaterialReady",
  review_reminder: "ReviewReminder",
  review_due: "ReviewDue",
  slow_brief_ok: "SlowBriefOk",
  slow_brief_failed: "SlowBriefFailed",
  slow_plan_ok: "SlowPlanOk",
  slow_plan_none: "SlowPlanNone",
  slow_manual_ok: "SlowManualOk",
  slow_manual_failed: "SlowManualFailed",
  slow_material_ok: "SlowMaterialOk",
  slow_material_failed: "SlowMaterialFailed",
  // Team invitation (D108): to an address, not a login
  team_invite: "TeamInvite",
  // Review links (D108): the link goes to an address; comments and
  // approvals made through it go to the customer
  review_link: "ReviewLink",
  review_consent: "ReviewConsent",
  review_comment: "ReviewComment",
  review_approved: "ReviewApproved",
  consent_refused: "ConsentRefused",
  // Monthly summary per site (M7), src/lib/notify/monthly.js
  monthly_summary: "MonthlySummary",
  // Admin alerts (D115)
  admin_incidents: "AdminIncidents",
  admin_failed_jobs: "AdminFailedJobs",
};

const escapeHtml = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

/**
 * Subject, HTML and text for one email (Polish strings from messages/).
 * `params`: `name` (greeting), `url` (the one button), plus whatever the
 * kind's strings use (`title`, `site`, `date`, ...). `items`: lines for a
 * list (admin alerts), each rendered with the kind's `item` string.
 * Keys a kind may have: subject, body, detail, button, item, greeting,
 * footer; greeting and footer fall back to `Emails.Common`.
 * `sections` (monthly summary): [{ key, items, more, ...values }], each
 * rendered from `sections.<key>`: `heading`, one line per item from the
 * item's own `key` (default `item`; an item with `href` becomes a link),
 * `more` when `more` > 0 (items left out), and `note`.
 */
export function renderEmail(kind, params = {}, locale = "pl") {
  const ns = EMAIL_KINDS[kind];
  if (!ns) throw new Error(`unknown email kind "${kind}"`);
  const t = createTranslator({ locale, messages, namespace: `Emails.${ns}` });
  const common = createTranslator({ locale, messages, namespace: "Emails.Common" });
  const pick = (key) =>
    t.has(key) ? t(key, params) : common.has(key) ? common(key, params) : null;
  const { url, items = [] } = params;
  const greeting = params.name ? pick("greeting") : common("greetingNoName");
  const subject = t("subject", params);
  const paragraphs = [pick("body"), t.has("detail") ? t("detail", params) : null].filter(Boolean);
  const lines = items.map((it) => t("item", it));
  const sections = (params.sections ?? []).map((s) => renderSection(t, s));
  const button = url && t.has("button") ? t("button", params) : null;
  const footer = pick("footer");

  const p = (text, style = "") => `<p${style ? ` style="${style}"` : ""}>${escapeHtml(text)}</p>`;
  const small = "font-size:13px;color:#555";
  const li = (l) =>
    l.href
      ? `<li><a href="${escapeHtml(l.href)}" style="color:#111">${escapeHtml(l.text)}</a></li>`
      : `<li>${escapeHtml(l.text)}</li>`;
  const html = [
    `<!doctype html><html lang="${locale}"><body style="font-family:Arial,sans-serif;line-height:1.5;color:#111">`,
    p(greeting),
    ...paragraphs.map((x) => p(x)),
    lines.length ? `<ul>${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul>` : "",
    ...sections.map((s) =>
      [
        s.heading ? p(s.heading, "margin-bottom:4px;font-weight:bold") : "",
        s.lines.length ? `<ul style="margin-top:4px">${s.lines.map(li).join("")}</ul>` : "",
        s.note ? p(s.note, small) : "",
      ].join("\n"),
    ),
    button
      ? `<p><a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 16px;background:#111;color:#fff;text-decoration:none;border-radius:6px">${escapeHtml(button)}</a></p>`
      : "",
    url ? p(url, small) : "",
    footer ? p(footer, small) : "",
    "</body></html>",
  ]
    .filter(Boolean)
    .join("\n");
  const text = [
    greeting,
    ...paragraphs,
    lines.length ? lines.map((l) => `- ${l}`).join("\n") : null,
    ...sections.map((s) =>
      [
        s.heading,
        ...s.lines.map((l) => (l.href ? `- ${l.text}: ${l.href}` : `- ${l.text}`)),
        s.note,
      ]
        .filter(Boolean)
        .join("\n"),
    ),
    button ? `${button}: ${url}` : url,
    footer,
  ]
    .filter(Boolean)
    .join("\n\n")
    .concat("\n");
  return { subject, html, text };
}

/** One `sections` entry: { heading, lines: [{ text, href }], note }. */
function renderSection(t, { key, items = [], more = 0, ...values }) {
  const k = (name) => `sections.${key}.${name}`;
  const opt = (name, v = values) => (t.has(k(name)) ? t(k(name), v) : null);
  const lines = items.map((it) => ({
    text: t(k(it.key ?? "item"), { ...values, ...it }),
    href: it.href ?? null,
  }));
  if (more > 0) lines.push({ text: t(k("more"), { ...values, count: more }), href: null });
  return { heading: opt("heading"), lines, note: opt("note") };
}

/**
 * Addresses that can never receive mail (RFC 2606 / RFC 6761 reserved
 * names: example.com, *.test, ...). Test logins use them; Resend refuses
 * them, so they are not sent and not retried.
 */
export function undeliverableAddress(email) {
  const domain = String(email ?? "")
    .split("@")
    .pop()
    .toLowerCase()
    .replace(/\.$/, "");
  return /(^|\.)(example\.(com|net|org)|test|example|invalid|localhost)$/.test(domain);
}

export function emailSend(log) {
  return async (jobs) => {
    for (const job of jobs) await sendOne(job, log);
  };
}

/**
 * Who gets the e-mail: { email, name }, or null to skip it. Logins by id; a
 * team invitation or a review link goes to its address while it is open
 * and this send is the latest (a resend makes the older link useless). A verification
 * e-mail is skipped once the address is verified (an invitation link
 * verifies it, D108).
 */
async function recipient(db, { kind, userId, params }) {
  if (kind === "team_invite") {
    const [inv] = await db
      .select()
      .from(customerInvitations)
      .where(eq(customerInvitations.id, String(params?.invitationId ?? "")));
    const open =
      inv &&
      !inv.acceptedAt &&
      !inv.cancelledAt &&
      inv.expiresAt > new Date() &&
      inv.sentCount === params?.sentCount;
    return open ? { email: inv.email, name: null } : null;
  }
  if (kind === "review_link" || kind === "review_consent") {
    // Only the latest send of a link still open (a new send replaces the token).
    const [link] = await db
      .select()
      .from(reviewLinks)
      .where(eq(reviewLinks.id, String(params?.linkId ?? "")));
    const open =
      link?.email &&
      !link.revokedAt &&
      link.expiresAt > new Date() &&
      link.sentCount === params?.sentCount;
    return open ? { email: link.email, name: null } : null;
  }
  const [user] = await db
    .select({ email: authUsers.email, name: authUsers.name, verified: authUsers.emailVerified })
    .from(authUsers)
    .where(eq(authUsers.id, userId ?? ""));
  if (!user || (kind === "verify_email" && user.verified)) return null;
  return user;
}

async function sendOne(job, log) {
  const { kind } = job.data;
  const db = getDb();
  const config = getConfig();

  const user = await recipient(db, job.data);
  if (!user) {
    log.warn("email skipped: no recipient (gone, verified or outdated)", { kind, jobId: job.id });
    return;
  }

  const entry = job.data.emailLogId
    ? await notificationEntry(db, job.data.emailLogId)
    : await authEntry(db, job.data);
  if (!entry) {
    log.warn("email skipped: no email_log row", { kind, jobId: job.id });
    return;
  }
  if (entry.status === "sent") return;
  const customerId = entry.customerId;

  const params = job.data.params ?? { url: job.data.url };
  const { subject, html, text } = renderEmail(kind, { ...params, name: user.name });

  if (!config.resendApiKey) {
    if (config.isProd) throw new Error("RESEND_API_KEY missing");
    log.info("email (dev, not sent)", { kind, to: user.email, subject, url: params.url, text });
    await markSent(db, entry.id, "dev-log");
    return;
  }

  if (undeliverableAddress(user.email)) {
    log.warn("email skipped: reserved test domain", { kind, jobId: job.id });
    await db
      .update(emailLog)
      .set({ status: "failed", error: "undeliverable address (reserved test domain)" })
      .where(eq(emailLog.id, entry.id));
    return;
  }

  const resend = new Resend(config.resendApiKey);
  const data = await withApiCall(
    {
      provider: "resend",
      operation: "emails.send",
      purpose: "email",
      customerId,
      costScope: customerId ? "customer" : "shared",
      pgbossJobId: job.id,
    },
    async () => {
      const { data, error } = await resend.emails.send(
        {
          from: config.emailFrom,
          to: [user.email],
          subject,
          html,
          text,
          tags: [{ name: "kind", value: kind }],
        },
        { idempotencyKey: `email/${entry.id}` },
      );
      if (error) {
        throw Object.assign(new Error(`Resend: ${error.message}`), {
          statusCode: error.statusCode,
        });
      }
      return {
        result: data,
        units: [{ item: "email", unit: "email", quantity: 1 }],
        providerRequestId: data.id,
      };
    },
    db,
  );
  await markSent(db, entry.id, data.id);
}

async function notificationEntry(db, id) {
  const [row] = await db.select().from(emailLog).where(eq(emailLog.id, id));
  return row ?? null;
}

/** Auth e-mails: the row is created here, keyed by the token. */
async function authEntry(db, { kind, userId, tokenKey }) {
  const customerId = await getCustomerIdForUser(userId, db);
  await db
    .insert(emailLog)
    .values({ customerId, userId, kind, periodKey: tokenKey })
    .onConflictDoNothing();
  // Normally one row; two if the customer appeared between retries.
  const entries = await db
    .select()
    .from(emailLog)
    .where(
      and(eq(emailLog.userId, userId), eq(emailLog.kind, kind), eq(emailLog.periodKey, tokenKey)),
    )
    .orderBy(asc(emailLog.createdAt));
  return entries.find((e) => e.status === "sent") ?? entries[0] ?? null;
}

async function markSent(db, id, providerMessageId) {
  await db
    .update(emailLog)
    .set({ status: "sent", sentAt: new Date(), providerMessageId })
    .where(eq(emailLog.id, id));
}
