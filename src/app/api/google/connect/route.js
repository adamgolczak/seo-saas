// "Połącz z Google" (D170): GET /api/google/connect?site=<id>&back=<path>
// sends the signed-in customer to Google's consent screen. `product=ga`
// asks for Google Analytics 4 instead (D176, D177: Pro, its own grant). The signed state
// rides in a short-lived cookie and comes back with Google's redirect.
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { safeNext } from "@/lib/safe-next.js";
import { getConfig } from "@/lib/config.js";
import { STATE_COOKIE, authUrl, googleConfigured, newState } from "@/lib/google/client.js";
import { getConnection } from "@/lib/google/connection.js";
import { gaAllowed, getGaConnection } from "@/lib/google/ga.js";

export async function GET(request) {
  const url = new URL(request.url);
  const { user, scope, access } = await requireCustomer();
  const site = await getCustomerSite(scope, url.searchParams.get("site"));
  if (!site) redirect("/app");
  const product = url.searchParams.get("product") === "ga" ? "ga" : "gsc";
  const page = `/app/sites/${site.id}/connections/${product === "ga" ? "analytics" : "search-console"}`;
  const backParam = url.searchParams.get("back");
  const back = backParam ? safeNext(backParam) : page;
  if (!access?.hasAccess) redirect("/app/billing");
  if (!googleConfigured()) redirect(`${page}?google=unavailable`);
  if (product === "ga" && !(await gaAllowed(site.customerId))) redirect(`${page}?ga=pro`);

  // Prefill the account: the one GA4 used before, else Search Console's.
  const old = await getConnection(site.id);
  const oldGa = product === "ga" ? await getGaConnection(site.id) : null;
  const loginHint = (product === "ga" ? oldGa?.googleEmail : null) ?? old?.googleEmail;
  const state = newState({ siteId: site.id, userId: user.id, back, product });
  (await cookies()).set(STATE_COOKIE, state.cookie, {
    httpOnly: true,
    secure: getConfig().isProd,
    sameSite: "lax",
    path: "/api/google",
    maxAge: 15 * 60,
  });
  redirect(authUrl({ state: state.value, loginHint: loginHint ?? undefined, product }));
}
