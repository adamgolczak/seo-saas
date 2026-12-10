// Google's redirect after the consent screen (D170). Checks the state
// cookie, exchanges the code (the customer waits, the code lives minutes),
// stores the grant and queues the property search (`google-connect`).
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { safeNext } from "@/lib/safe-next.js";
import { logger } from "@/lib/logger.js";
import {
  SCOPES,
  STATE_COOKIE,
  exchangeCode,
  missingScopes,
  readState,
} from "@/lib/google/client.js";
import { saveAuthorization } from "@/lib/google/connection.js";
import { gaAllowed, saveGaAuthorization } from "@/lib/google/ga.js";

// `?google=…` for Search Console, `?ga=…` for GA4 (D176).
function withFlag(path, flag, product = "gsc") {
  return `${path}${path.includes("?") ? "&" : "?"}${product === "ga" ? "ga" : "google"}=${flag}`;
}

export async function GET(request) {
  const url = new URL(request.url);
  const { user, scope } = await requireCustomer();
  const jar = await cookies();
  const state = readState(jar.get(STATE_COOKIE)?.value, url.searchParams.get("state"), {
    userId: user.id,
  });
  jar.delete({ name: STATE_COOKIE, path: "/api/google" });
  if (!state) redirect("/app");
  const site = await getCustomerSite(scope, state.siteId);
  if (!site) redirect("/app");
  const { product } = state;
  const back = safeNext(
    state.back ??
      `/app/sites/${site.id}/connections/${product === "ga" ? "analytics" : "search-console"}`,
  );

  const code = url.searchParams.get("code");
  if (!code)
    redirect(
      withFlag(
        back,
        url.searchParams.get("error") === "access_denied" ? "denied" : "error",
        product,
      ),
    );

  let tokens;
  try {
    tokens = await exchangeCode(code, { customerId: site.customerId, siteId: site.id });
  } catch (err) {
    logger.warn("google code exchange failed", { siteId: site.id, err: err.message });
    redirect(withFlag(back, "error", product));
  }
  if (product === "ga") {
    if (!(await gaAllowed(site.customerId))) redirect(withFlag(back, "pro", "ga"));
    if (!tokens.refreshToken || missingScopes(tokens.scope, "ga").length) {
      redirect(withFlag(back, "scopes", "ga"));
    }
    await saveGaAuthorization({ site, userId: user.id, tokens });
    redirect(withFlag(back, "started", "ga"));
  }
  const missing = missingScopes(tokens.scope);
  if (!tokens.refreshToken || missing.includes(SCOPES.webmasters)) {
    redirect(withFlag(back, "scopes"));
  }
  await saveAuthorization({ site, userId: user.id, tokens });
  redirect(withFlag(back, "started"));
}
