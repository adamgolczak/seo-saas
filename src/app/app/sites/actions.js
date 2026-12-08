"use server";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/index.js";
import { sites } from "@/db/schema/index.js";
import { requireAdmin, requireCustomer } from "@/lib/session.js";
import { disconnectSite, getCustomerSite } from "@/lib/sites.js";
import { enqueueCommand } from "@/lib/plugin/outbox.js";
import { requestWakeup } from "@/lib/plugin/nudge.js";
import { queueTestPost } from "@/lib/plugin/test-post.js";

async function ownSite(formData) {
  const { user, customerId, scope } = await requireCustomer();
  const site = await getCustomerSite(scope, String(formData.get("siteId")));
  if (!site) redirect("/app/sites");
  return { user, site };
}

/** "Synchronizuj teraz": a full sync on the plugin's next pull, nudged now. */
export async function syncNowAction(_prev, formData) {
  const { site } = await ownSite(formData);
  if (site.connectionStatus === "pending" || site.connectionStatus === "disconnected") {
    return { ok: false, error: "notConnected" };
  }
  await getDb().transaction((tx) =>
    enqueueCommand(tx, { siteId: site.id, kind: "sync_request", payload: { reason: "manual" } }),
  );
  await requestWakeup(site.id, "manual_sync");
  refresh();
  return { ok: true, message: "syncQueued" };
}

export async function disconnectAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  await disconnectSite({ siteId: site.id, actorKind: "user", actorUserId: user.id, reason: "app" });
  refresh();
  return { ok: true, message: "disconnected" };
}

/** Admin only: publish, update or unpublish the test post on any site. */
export async function testPostAction(_prev, formData) {
  const admin = await requireAdmin();
  const action = String(formData.get("intent"));
  if (!["publish", "update", "unpublish"].includes(action)) return { ok: false, error: "generic" };
  const siteId = String(formData.get("siteId"));
  if (!/^[0-9a-f-]{36}$/.test(siteId)) return { ok: false, error: "generic" };
  const [site] = await getDb().select().from(sites).where(eq(sites.id, siteId));
  if (!site || site.connectionStatus === "pending" || site.connectionStatus === "disconnected") {
    return { ok: false, error: "notConnected" };
  }
  await queueTestPost({ site, action, adminUserId: admin.id });
  refresh();
  return { ok: true, message: "testQueued" };
}
