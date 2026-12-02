"use server";
import { redirect } from "next/navigation";
import { requireCustomer } from "@/lib/session.js";
import { createCheckoutUrl, createPortalUrl } from "@/lib/billing.js";
import { polarConfigured } from "@/lib/polar.js";
import { logger } from "@/lib/logger.js";

const log = logger.child({ mod: "billing" });

export async function startCheckout() {
  const { user, customerId, access } = await requireCustomer();
  // R27: never offer a second subscription while one gives access.
  if (access?.hasAccess || !polarConfigured()) redirect("/app/billing");
  let url;
  try {
    url = await createCheckoutUrl({ customerId, user });
  } catch (err) {
    log.error("checkout creation failed", { customerId, err: err.message });
    redirect("/app/billing?checkout=error");
  }
  redirect(url);
}

export async function openPortal() {
  const { customerId } = await requireCustomer();
  let url;
  try {
    url = await createPortalUrl({ customerId });
  } catch (err) {
    log.error("portal session failed", { customerId, err: err.message });
    redirect("/app/billing?checkout=error");
  }
  redirect(url ?? "/app/billing");
}
