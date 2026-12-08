"use server";
// Content calendar and keyword planning (M4).
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { requireAccess } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import {
  CalendarError,
  addCustomerTitle,
  approveTopic,
  editItem,
  moveItem,
  removeItem,
  reorderItem,
  restoreItem,
  saveApprovalSettings,
  saveScheduleSettings,
  scheduleReserveItem,
} from "@/lib/planning/calendar.js";
import { PlanError, requestTopUp, startManualRun } from "@/lib/planning/runs.js";
import { addSource, removeSource, setSourceMode } from "@/lib/planning/topic.js";
import {
  WriteNowError,
  handOffItem,
  writeFirstArticles,
  writeNow,
} from "@/lib/articles/handoff.js";
import { logger } from "@/lib/logger.js";

async function ownSite(formData) {
  const ctx = await requireAccess();
  const site = await getCustomerSite(ctx.scope, String(formData.get("siteId")));
  if (!site) redirect("/app/sites");
  return { ...ctx, site };
}

function fail(err, action) {
  if (err instanceof CalendarError || err instanceof PlanError) {
    return { ok: false, error: err.code };
  }
  logger.error("calendar action failed", { action, err: err.message });
  return { ok: false, error: "generic" };
}

const text = (formData, name) => (formData.has(name) ? String(formData.get(name)) : undefined);

/** One button per item: move up/down, skip, swap, reject, restore, approve, schedule. */
export async function itemAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  const itemId = String(formData.get("itemId"));
  const intent = String(formData.get("intent"));
  const args = { siteId: site.id, itemId, userId: user.id };
  try {
    if (intent === "up" || intent === "down") await moveItem({ ...args, direction: intent });
    else if (intent === "skip" || intent === "swap" || intent === "reject") {
      const { refill } = await removeItem({ ...args, kind: intent });
      if (refill) await requestTopUp(site.id, "refill");
    } else if (intent === "restore") await restoreItem(args);
    else if (intent === "approve") {
      const { filled } = await approveTopic(args);
      // It took a date a failed article left empty (D130): write it now.
      if (filled) {
        await handOffItem(itemId).catch((err) =>
          logger.warn("vacant date handoff failed", { err: err.message }),
        );
      }
      // An approved topic can be the customer's first article (D125).
      await writeFirstArticles({ customerId: site.customerId }).catch((err) =>
        logger.warn("first article check failed", { err: err.message }),
      );
    } else if (intent === "schedule") await scheduleReserveItem(args);
    else if (intent === "replan") await startManualRun(args);
    else return { ok: false, error: "bad_request" };
  } catch (err) {
    return fail(err, intent);
  }
  refresh();
  return { ok: true, message: intent };
}

/** Drag and drop on the calendar: put an item on another item's date. */
/**
 * "Akceptuj wszystkie" (direction A): approve every topic the page listed
 * as waiting (`itemId` repeated). Each goes through approveTopic, which
 * checks the site and that the topic still waits; one that no longer
 * waits is skipped, not an error.
 */
export async function approveAllAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  const ids = [...new Set(formData.getAll("itemId").map(String))].slice(0, 100);
  let approved = 0;
  try {
    for (const itemId of ids) {
      try {
        const { filled } = await approveTopic({ siteId: site.id, itemId, userId: user.id });
        approved += 1;
        if (filled) {
          await handOffItem(itemId).catch((err) =>
            logger.warn("vacant date handoff failed", { err: err.message }),
          );
        }
      } catch (err) {
        if (!(err instanceof CalendarError && err.code === "bad_request")) throw err;
      }
    }
    if (approved) {
      await writeFirstArticles({ customerId: site.customerId }).catch((err) =>
        logger.warn("first article check failed", { err: err.message }),
      );
    }
  } catch (err) {
    return fail(err, "approveAll");
  }
  refresh();
  return { ok: true, message: "approveAll" };
}

export async function reorderAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  try {
    await reorderItem({
      siteId: site.id,
      itemId: String(formData.get("itemId")),
      targetId: String(formData.get("targetId")),
      userId: user.id,
    });
  } catch (err) {
    return fail(err, "reorder");
  }
  refresh();
  return { ok: true, message: "reorder" };
}

/** Edit title, notes, sources mode (and the keyword of an own title). */
export async function editItemAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  const itemId = String(formData.get("itemId"));
  try {
    const { replan } = await editItem({
      siteId: site.id,
      itemId,
      userId: user.id,
      title: text(formData, "title"),
      notes: text(formData, "notes"),
      sourceMode: text(formData, "sourceMode"),
      keyword: text(formData, "keyword"),
    });
    if (replan) await startManualRun({ siteId: site.id, itemId, userId: user.id });
  } catch (err) {
    return fail(err, "edit");
  }
  refresh();
  return { ok: true, message: "saved" };
}

/** "Dodaj własny temat" (D17). */
export async function addTitleAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  try {
    const item = await addCustomerTitle({
      siteId: site.id,
      userId: user.id,
      title: text(formData, "title"),
      keyword: text(formData, "keyword"),
      notes: text(formData, "notes"),
      date: text(formData, "date") || null,
      sourceMode: formData.get("onlyMine") ? "only_mine" : "mixed",
    });
    await startManualRun({ siteId: site.id, itemId: item.id, userId: user.id });
  } catch (err) {
    return fail(err, "addTitle");
  }
  refresh();
  return { ok: true, message: "titleAdded", at: Date.now() };
}

/** Ustawienia: publishing days and hour (D9). */
export async function scheduleSettingsAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  try {
    await saveScheduleSettings({
      siteId: site.id,
      userId: user.id,
      publishDays: formData.getAll("days").map(Number),
      publishTime: String(formData.get("time") ?? ""),
    });
    await requestTopUp(site.id, "settings");
  } catch (err) {
    return fail(err, "schedule");
  }
  refresh();
  return { ok: true, message: "saved" };
}

/** Ustawienia: article approval mode and window, topic approval (D20, D33). */
export async function approvalSettingsAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  try {
    await saveApprovalSettings({
      siteId: site.id,
      userId: user.id,
      approvalMode: String(formData.get("approvalMode") ?? ""),
      autoAfterDays: Number(formData.get("autoAfterDays") ?? site.autoAfterDays),
      topicApproval: formData.get("topicApproval") === "on",
    });
    await requestTopUp(site.id, "settings");
  } catch (err) {
    return fail(err, "approval");
  }
  refresh();
  return { ok: true, message: "saved" };
}

/**
 * "Napisz teraz" (D109): write this topic at once (Pro). On success the
 * customer lands on the article, which shows the writing progress.
 */
export async function writeNowAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  let articleId;
  try {
    ({ articleId } = await writeNow({
      siteId: site.id,
      itemId: String(formData.get("itemId")),
      userId: user.id,
    }));
  } catch (err) {
    if (err instanceof WriteNowError) return { ok: false, error: err.code };
    return fail(err, "writeNow");
  }
  redirect(`/app/sites/${site.id}/articles/${articleId}`);
}

/** "Zaplanuj teraz": fill free slots now instead of waiting for the daily run. */
export async function planNowAction(_prev, formData) {
  const { site } = await ownSite(formData);
  try {
    await requestTopUp(site.id, "manual_request");
  } catch (err) {
    return fail(err, "planNow");
  }
  refresh();
  return { ok: true, message: "planQueued" };
}

/** Own sources of one topic (D18): add a link or pasted text. */
export async function sourceAddAction(_prev, formData) {
  const { site } = await ownSite(formData);
  try {
    await addSource({
      siteId: site.id,
      itemId: String(formData.get("itemId")),
      kind: String(formData.get("kind")),
      url: text(formData, "url"),
      text: text(formData, "text"),
      title: text(formData, "title"),
    });
  } catch (err) {
    return fail(err, "source_add");
  }
  refresh();
  return { ok: true, message: "sourceAdded" };
}

export async function sourceRemoveAction(_prev, formData) {
  const { site } = await ownSite(formData);
  try {
    await removeSource({
      siteId: site.id,
      itemId: String(formData.get("itemId")),
      sourceId: String(formData.get("sourceId")),
    });
  } catch (err) {
    return fail(err, "source_remove");
  }
  refresh();
  return { ok: true, message: "sourceRemoved" };
}

/** "Moje źródła i nasze badanie" or "Tylko moje źródła". */
export async function sourceModeAction(_prev, formData) {
  const { site } = await ownSite(formData);
  try {
    await setSourceMode({
      siteId: site.id,
      itemId: String(formData.get("itemId")),
      sourceMode: String(formData.get("sourceMode")),
    });
  } catch (err) {
    return fail(err, "source_mode");
  }
  refresh();
  return { ok: true, message: "saved" };
}
