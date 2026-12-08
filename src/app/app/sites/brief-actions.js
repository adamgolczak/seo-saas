"use server";
// Onboarding: brief review screen, guidelines and authors (M3).
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { requireAccess, requireAdmin } from "@/lib/session.js";
import { createSite, getCustomerSite } from "@/lib/sites.js";
import { FIELD_BY_PATH } from "@/lib/brief/fields.js";
import {
  BriefError,
  addAuthor,
  approveVersion,
  createAuthor,
  newAuthorEmails,
  removeFailedAuthor,
  saveCustomerField,
  saveGuidelines,
  setDefaultAuthor,
  startBriefRun,
  updateAuthor,
} from "@/lib/brief/runs.js";
import { logger } from "@/lib/logger.js";
import { planLimits } from "@/lib/limits.js";

async function ownSite(formData) {
  const ctx = await requireAccess();
  const site = await getCustomerSite(ctx.scope, String(formData.get("siteId")));
  if (!site) redirect("/app/sites");
  return { ...ctx, site };
}

function fail(err, action) {
  if (err instanceof BriefError) return { ok: false, error: err.code };
  logger.error("brief action failed", { action, err: err.message });
  return { ok: false, error: "generic" };
}

const connected = (site) =>
  site.connectionStatus === "connected" || site.connectionStatus === "stale";

/** "Utwórz profil" / "Odczytaj stronę ponownie" / "Zaproponuj ponownie". */
export async function startBriefAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  const request = String(formData.get("request") ?? "full");
  // Customers onboard after connecting; admins also before (D45).
  if (!connected(site) && user.role !== "admin") return { ok: false, error: "connectFirst" };
  try {
    await startBriefRun({ siteId: site.id, request, userId: user.id });
  } catch (err) {
    return fail(err, "start");
  }
  refresh();
  return { ok: true, message: request === "full" ? null : "regenerateQueued" };
}

/** Save one field. `value` is JSON from the field editor. */
export async function saveFieldAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  const path = String(formData.get("path"));
  if (!FIELD_BY_PATH.has(path)) return { ok: false, error: "bad_field" };
  let value;
  try {
    value = JSON.parse(String(formData.get("value")));
  } catch {
    return { ok: false, error: "invalid_value" };
  }
  try {
    await saveCustomerField({ siteId: site.id, path, value, userId: user.id });
  } catch (err) {
    return fail(err, "saveField");
  }
  refresh();
  return { ok: true, message: "saved" };
}

export async function approveBriefAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  try {
    await approveVersion({
      siteId: site.id,
      versionId: String(formData.get("versionId")),
      userId: user.id,
    });
  } catch (err) {
    return fail(err, "approve");
  }
  refresh();
  return { ok: true, message: "approved" };
}

export async function saveGuidelinesAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  try {
    await saveGuidelines({
      siteId: site.id,
      text: String(formData.get("guidelines") ?? ""),
      userId: user.id,
    });
  } catch (err) {
    return fail(err, "guidelines");
  }
  refresh();
  return { ok: true, message: "guidelinesSaved" };
}

const lines = (v) =>
  String(v ?? "")
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);

export async function updateAuthorAction(_prev, formData) {
  const { site } = await ownSite(formData);
  const authorId = String(formData.get("authorId"));
  const intent = String(formData.get("intent") ?? "save");
  try {
    if (intent === "default") await setDefaultAuthor({ siteId: site.id, authorId });
    else if (intent === "remove") await removeFailedAuthor({ siteId: site.id, authorId });
    else if (intent === "deactivate" || intent === "activate") {
      await updateAuthor({ siteId: site.id, authorId, active: intent === "activate" });
    } else {
      await updateAuthor({
        siteId: site.id,
        authorId,
        roleText: String(formData.get("roleText") ?? ""),
        expertise: lines(formData.get("expertise")),
        styleNotes: String(formData.get("styleNotes") ?? ""),
        // Only linked authors show the bio field.
        bio: formData.has("bio") ? String(formData.get("bio")) : undefined,
      });
    }
  } catch (err) {
    return fail(err, "author");
  }
  refresh();
  return { ok: true, message: "saved" };
}

/** New author: the plugin creates the WordPress account (D47); e-mails by plan (newAuthorEmails). */
export async function createAuthorAction(_prev, formData) {
  const { user, site, customerId } = await ownSite(formData);
  const { reviewLinks } = await planLimits(customerId);
  try {
    await createAuthor({
      siteId: site.id,
      userId: user.id,
      name: String(formData.get("name") ?? ""),
      ...newAuthorEmails(
        {
          email: formData.get("email"),
          wpLogin: formData.get("wpLogin") === "on",
          canApprove: formData.get("reviewCanApprove") === "on",
          consentRequired: formData.get("consentRequired") === "on",
        },
        reviewLinks,
      ),
      roleText: String(formData.get("roleText") ?? ""),
      expertise: lines(formData.get("expertise")),
      bio: String(formData.get("bio") ?? ""),
    });
  } catch (err) {
    return fail(err, "createAuthor");
  }
  // From /authors/new (D153): back to the list, where the new author shows
  // "Konto pojawi się za chwilę" until the plugin has created the account.
  if (formData.get("back") === "list") redirect(`/app/sites/${site.id}/authors`);
  refresh();
  return { ok: true, message: "queued" };
}

export async function addAuthorAction(_prev, formData) {
  const { site } = await ownSite(formData);
  const wpUserId = Number(formData.get("wpUserId"));
  if (!Number.isInteger(wpUserId)) return { ok: false, error: "bad_user" };
  try {
    await addAuthor({ siteId: site.id, wpUserId });
  } catch (err) {
    return fail(err, "addAuthor");
  }
  if (formData.get("back") === "list") redirect(`/app/sites/${site.id}/authors`);
  refresh();
  return { ok: true, message: "saved" };
}

/**
 * Admin only (D45): add a site by URL without the plugin and start its
 * onboarding, to test the brief on live client sites. Not counted against
 * the plan's site limit; costs are logged on the admin's own customer.
 */
export async function adminAddSiteAction(_prev, formData) {
  const admin = await requireAdmin();
  const { customerId } = await requireAccess();
  let site;
  try {
    site = await createSite({
      customerId,
      url: String(formData.get("url") ?? ""),
      userId: admin.id,
      skipLimit: true,
    });
    await startBriefRun({ siteId: site.id, userId: admin.id });
  } catch (err) {
    if (err.code === "invalid_url") return { ok: false, error: "invalid_url" };
    logger.error("admin add site failed", { err: err.message });
    return { ok: false, error: "generic" };
  }
  redirect(`/app/sites/${site.id}/brief`);
}
