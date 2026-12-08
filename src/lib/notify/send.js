// Queueing notification e-mails (D111). The `email_log` row is the outbox:
// it is inserted in the caller's transaction (its unique key makes a second
// try a no-op), and the `email-send` job is created in the same transaction,
// so an e-mail is queued exactly when the change that caused it commits.
import { sql } from "drizzle-orm";
import { emailLog } from "../../db/schema/index.js";
import { sendJob } from "../../jobs/producer.js";
import { QUEUES } from "../../jobs/queues.js";
import { getConfig } from "../config.js";

/** Absolute link into the app for an e-mail button. */
export const appLink = (path) => `${getConfig().appUrl}${path}`;

/**
 * Queue one e-mail unless the same (customer, user, kind, key) was queued
 * before. Returns true when it was queued now.
 */
export async function queueEmail(
  tx,
  { customerId = null, userId, kind, periodKey, params },
  send = sendJob,
) {
  const [row] = await tx
    .insert(emailLog)
    .values({ customerId, userId, kind, periodKey })
    .onConflictDoNothing()
    .returning({ id: emailLog.id });
  if (!row) return false;
  await send(QUEUES.EMAIL_SEND, { emailLogId: row.id, kind, userId, params }, {}, tx);
  return true;
}

/**
 * Who gets a customer's e-mails: every member of the account (D108), and
 * only while the customer has access. A cancelled customer gets nothing;
 * their pipeline has stopped anyway. With a site, only people who see it
 * (D139: every site, or that one chosen).
 */
export async function customerRecipients(tx, customerId, siteId = null) {
  const { rows } = await tx.execute(sql`
    SELECT m.user_id
    FROM customer_members m
    JOIN customer_access a ON a.customer_id = m.customer_id AND a.has_access
    WHERE m.customer_id = ${customerId}
      ${siteId ? sql`AND (m.site_ids IS NULL OR ${siteId}::uuid = ANY (m.site_ids))` : sql``}
    ORDER BY m.user_id
  `);
  return rows.map((r) => r.user_id);
}

/** Admin users (Better Auth admin role) for alerts (D115). */
export async function adminRecipients(tx) {
  const { rows } = await tx.execute(sql`
    SELECT id FROM auth_users
    WHERE 'admin' = ANY (string_to_array(coalesce(role, ''), ','))
    ORDER BY id
  `);
  return rows.map((r) => r.id);
}

/** A site as named in e-mails: its name (the domain unless renamed), else its address. */
export const siteLabel = (site) =>
  site.name ||
  String(site.url ?? "")
    .replace(/^https?:\/\//, "")
    .replace(/\/$/, "");

/** "czwartek, 10 grudnia" in the site's timezone. */
export function polishDate(date, timeZone = "Europe/Warsaw") {
  return new Intl.DateTimeFormat("pl-PL", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone,
  }).format(new Date(date));
}
