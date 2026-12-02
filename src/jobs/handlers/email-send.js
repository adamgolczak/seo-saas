// `email-send` job: one transactional email through Resend (D1).
// Idempotent: an `email_log` row per (user, kind, token) is created first,
// its id is Resend's idempotency key, and a `sent` row is never sent again.
// Without RESEND_API_KEY outside production, the email is written to the
// worker log instead (local development).
import { createTranslator } from "next-intl";
import { Resend } from "resend";
import { and, asc, eq } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { authUsers, emailLog } from "../../db/schema/index.js";
import { getConfig } from "../../lib/config.js";
import { withApiCall } from "../../lib/costs.js";
import { getCustomerIdForUser } from "../../lib/customers.js";
import messages from "../../../messages/pl.json" with { type: "json" };

const KINDS = {
  verify_email: "VerifyEmail",
  reset_password: "ResetPassword",
};

const escapeHtml = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

/** Subject, HTML and text for one email (Polish UI strings from messages/). */
export function renderEmail(kind, { name, url }, locale = "pl") {
  const ns = KINDS[kind];
  if (!ns) throw new Error(`unknown email kind "${kind}"`);
  const t = createTranslator({ locale, messages, namespace: `Emails.${ns}` });
  const greeting = t("greeting", { name });
  const subject = t("subject");
  const body = t("body");
  const button = t("button");
  const footer = t("footer");
  const html = `<!doctype html><html lang="${locale}"><body style="font-family:Arial,sans-serif;line-height:1.5;color:#111">
<p>${escapeHtml(greeting)}</p>
<p>${escapeHtml(body)}</p>
<p><a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 16px;background:#111;color:#fff;text-decoration:none;border-radius:6px">${escapeHtml(button)}</a></p>
<p style="font-size:13px;color:#555">${escapeHtml(url)}</p>
<p style="font-size:13px;color:#555">${escapeHtml(footer)}</p>
</body></html>`;
  const text = `${greeting}\n\n${body}\n\n${url}\n\n${footer}\n`;
  return { subject, html, text };
}

export function emailSend(log) {
  return async (jobs) => {
    for (const job of jobs) await sendOne(job, log);
  };
}

async function sendOne(job, log) {
  const { kind, userId, url, tokenKey } = job.data;
  const db = getDb();
  const config = getConfig();

  const [user] = await db
    .select({ email: authUsers.email, name: authUsers.name })
    .from(authUsers)
    .where(eq(authUsers.id, userId));
  if (!user) {
    log.warn("email skipped: user no longer exists", { kind, jobId: job.id });
    return;
  }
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
  if (entries.some((e) => e.status === "sent")) return;
  const entry = entries[0];

  const { subject, html, text } = renderEmail(kind, { name: user.name, url });

  if (!config.resendApiKey) {
    if (config.isProd) throw new Error("RESEND_API_KEY missing");
    log.info("email (dev, not sent)", { kind, to: user.email, subject, url });
    await markSent(db, entry.id, "dev-log");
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
        { from: config.emailFrom, to: [user.email], subject, html, text },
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

async function markSent(db, id, providerMessageId) {
  await db
    .update(emailLog)
    .set({ status: "sent", sentAt: new Date(), providerMessageId })
    .where(eq(emailLog.id, id));
}
