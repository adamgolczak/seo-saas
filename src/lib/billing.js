// Billing actions that run while the customer waits (checkout, customer
// portal). They call Polar inline (a redirect can't wait for a job) but are
// logged in api_calls like every external call.
import { eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { customers, planProducts } from "../db/schema/index.js";
import { getConfig } from "./config.js";
import { withApiCall } from "./costs.js";
import { getPolar } from "./polar.js";

/** Polar checkout URL for the Starter product. Our customer id is the external id. */
export async function createCheckoutUrl({ customerId, user }) {
  const config = getConfig();
  return withApiCall(
    { provider: "polar", operation: "checkouts.create", purpose: "billing", customerId },
    async () => {
      const checkout = await getPolar().checkouts.create({
        products: [config.polar.productId],
        external_customer_id: customerId,
        customer_email: user.email,
        customer_name: user.name,
        success_url: `${config.appUrl}/app/billing?checkout=success`,
        return_url: `${config.appUrl}/app/billing`,
        metadata: { customer_id: customerId },
      });
      return { result: checkout.url, providerRequestId: checkout.id };
    },
  );
}

/** Polar customer portal (cancel, change card, invoices). Null before the first checkout. */
export async function createPortalUrl({ customerId }) {
  const [c] = await getDb()
    .select({ polarCustomerId: customers.polarCustomerId })
    .from(customers)
    .where(eq(customers.id, customerId));
  if (!c?.polarCustomerId) return null;
  const config = getConfig();
  return withApiCall(
    { provider: "polar", operation: "customerSessions.create", purpose: "billing", customerId },
    async () => {
      const session = await getPolar().customerSessions.create({
        external_customer_id: customerId,
        return_url: `${config.appUrl}/app/billing`,
      });
      return { result: session.customer_portal_url, providerRequestId: session.id };
    },
  );
}

/**
 * Map POLAR_PRODUCT_ID to the Starter plan (R18). Older products stay mapped,
 * so a price change never leaves existing subscribers without a plan.
 */
export async function ensureConfiguredProductMapped(db = getDb()) {
  const productId = getConfig().polar.productId;
  if (!productId) return false;
  await db
    .insert(planProducts)
    .values({ polarProductId: productId, planCode: "starter", note: "POLAR_PRODUCT_ID" })
    .onConflictDoNothing();
  return true;
}
