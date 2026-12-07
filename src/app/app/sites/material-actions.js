"use server";
// "Artykuł z Twoich materiałów" (D78, D79).
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { requireAccess } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { CalendarError } from "@/lib/planning/calendar.js";
import { PlanError, startManualRun } from "@/lib/planning/runs.js";
import {
  FILE_MAX_BYTES,
  MAX_LINKS,
  MaterialError,
  createMaterial,
  discardMaterial,
  fileToText,
  pickTopic,
  retryMaterial,
} from "@/lib/planning/material.js";
import { logger } from "@/lib/logger.js";

async function ownSite(formData) {
  const ctx = await requireAccess();
  const site = await getCustomerSite(ctx.customerId, String(formData.get("siteId")));
  if (!site) redirect("/app/sites");
  return { ...ctx, site };
}

function fail(err, action) {
  if (err instanceof CalendarError || err instanceof PlanError) {
    // The own-title cap reads differently from the materials cap.
    return { ok: false, error: err.code === "too_many_today" ? "too_many_today_titles" : err.code };
  }
  if (err instanceof MaterialError) {
    return { ok: false, error: err.code, ...(err.row !== undefined ? { row: err.row } : {}) };
  }
  logger.error("material action failed", { action, err: err.message });
  return { ok: false, error: "generic" };
}

const text = (formData, name) => (formData.has(name) ? String(formData.get(name)) : undefined);

/** The text of an uploaded .txt / .docx file, put into the form for checking. */
export async function readFileAction(_prev, formData) {
  await ownSite(formData);
  const file = formData.get("file");
  if (!file || typeof file === "string" || !file.size) return { ok: false, error: "file_empty" };
  if (file.size > FILE_MAX_BYTES) return { ok: false, error: "file_too_big" };
  try {
    const out = await fileToText({
      name: file.name,
      type: file.type,
      bytes: new Uint8Array(await file.arrayBuffer()),
    });
    return { ok: true, ...out, at: Date.now() };
  } catch (err) {
    return fail(err, "read_file");
  }
}

/** "Zaproponuj tematy": store the material, queue the suggestions, open its page. */
export async function createMaterialAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  const urls = formData.getAll("linkUrl").map(String);
  const descriptions = formData.getAll("linkDescription").map(String);
  const links = urls
    .slice(0, MAX_LINKS + 2)
    .map((url, i) => ({ url, description: descriptions[i] ?? "" }));
  let material;
  try {
    material = await createMaterial({
      siteId: site.id,
      userId: user.id,
      text: text(formData, "text"),
      notes: text(formData, "notes"),
      links,
      date: text(formData, "date") || null,
      sourceMode: formData.get("onlyMine") ? "only_mine" : "mixed",
    });
  } catch (err) {
    return fail(err, "create");
  }
  redirect(`/app/sites/${site.id}/calendar/material/${material.id}`);
}

/** Pick a suggested topic (or an own title): onto the calendar, then the manual planner. */
export async function pickTopicAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  const choice = String(formData.get("choice") ?? "");
  if (!choice) return { ok: false, error: "choose" };
  try {
    const item = await pickTopic({
      siteId: site.id,
      materialId: String(formData.get("materialId")),
      index: choice === "own" ? null : choice,
      title: text(formData, "title"),
      keyword: text(formData, "keyword"),
      date: text(formData, "date") || null,
      userId: user.id,
    });
    await startManualRun({ siteId: site.id, itemId: item.id, userId: user.id });
  } catch (err) {
    return fail(err, "pick");
  }
  redirect(`/app/sites/${site.id}/calendar`);
}

export async function retryMaterialAction(_prev, formData) {
  const { site } = await ownSite(formData);
  try {
    await retryMaterial({ siteId: site.id, materialId: String(formData.get("materialId")) });
  } catch (err) {
    return fail(err, "retry");
  }
  refresh();
  return { ok: true };
}

export async function discardMaterialAction(_prev, formData) {
  const { site } = await ownSite(formData);
  try {
    await discardMaterial({ siteId: site.id, materialId: String(formData.get("materialId")) });
  } catch (err) {
    return fail(err, "discard");
  }
  redirect(`/app/sites/${site.id}/calendar`);
}
