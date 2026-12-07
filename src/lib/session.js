// Data access layer for the signed-in user (Next.js "DAL" pattern). Every
// page, Server Action and Route Handler that needs a user goes through here;
// the proxy's cookie check is only an optimistic redirect.
import "server-only";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { getAuth } from "./auth.js";
import { ensureCustomerForUser, getAccess } from "./customers.js";
import { hasAcceptedLegal } from "./legal.js";
import { safeNext } from "./safe-next.js";

export async function getSession() {
  // Read the request first: during prerendering this is where rendering
  // stops, before anything touches config or the database.
  const requestHeaders = await headers();
  return getAuth().api.getSession({ headers: requestHeaders });
}

/** The signed-in user, or a redirect to the login page. */
export async function requireUser() {
  const session = await getSession();
  if (!session) redirect("/login");
  return session.user;
}

/** Admin only (auth_users.role = 'admin', set by scripts/make-admin.mjs). */
export async function requireAdmin() {
  const user = await requireUser();
  if (user.role !== "admin") notFound(); // admin pages stay invisible
  return user;
}

const acceptedLegal = cache((userId) => hasAcceptedLegal(userId));

/**
 * Terms and privacy policy accepted in their current version (D116), or a
 * redirect to the one-time "Akceptuję" screen, which comes back to the
 * page asked for (the proxy passes its path in `x-seo-path`).
 */
async function requireLegalAcceptance(user) {
  if (await acceptedLegal(user.id)) return;
  const back = safeNext((await headers()).get("x-seo-path") ?? "/app");
  redirect(`/zgody?next=${encodeURIComponent(back)}`);
}

/** The user, their customer and the customer's access (customer_access). */
export async function requireCustomer() {
  const user = await requireUser();
  await requireLegalAcceptance(user);
  const customerId = await ensureCustomerForUser(user);
  const access = await getAccess(customerId);
  return { user, customerId, access };
}

/**
 * Access gate for paid features: no access (keep mode, D5) sends the
 * customer to the billing page.
 */
export async function requireAccess() {
  const ctx = await requireCustomer();
  if (!ctx.access?.hasAccess) redirect("/app/billing");
  return ctx;
}
