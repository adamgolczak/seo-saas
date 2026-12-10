// Text of a Dziennik pracy entry (D67) from its code and params. Pure: `t`
// is the translator for `Activity.events`, `format` next-intl's formatter.

/**
 * The muted line: one sentence per fact the event carries. `isAdmin`: also
 * why our own checks failed; the customer reads the outcome only (J.1, F3).
 */
export function detailOf(t, ev, format, { isAdmin = false } = {}) {
  const p = ev.params ?? {};
  const out = [];
  switch (ev.code) {
    case "plan_done":
    case "plan_no_fit":
      if (p.fetched != null)
        out.push(
          t("parts.counts", {
            fetched: p.fetched,
            bank: p.newInBank ?? 0,
            filtered: p.filtered ?? 0,
            duplicates: p.duplicates ?? 0,
          }),
        );
      if (p.sameIntent) {
        const ex = p.sameIntentExamples?.[0];
        out.push(
          ex?.with
            ? t("parts.sameIntentExample", {
                count: p.sameIntent,
                keyword: ex.keyword,
                with: ex.with,
              })
            : t("parts.sameIntent", { count: p.sameIntent }),
        );
      }
      if (p.covered) {
        const ex = p.coveredExamples?.[0];
        out.push(
          ex
            ? t("parts.coveredExample", { count: p.covered, keyword: ex.keyword })
            : t("parts.covered", { count: p.covered }),
        );
      }
      if (p.alreadyPlanned) out.push(t("parts.alreadyPlanned", { count: p.alreadyPlanned }));
      if (p.skippedKeywords) out.push(t("parts.skippedKeywords", { count: p.skippedKeywords }));
      if (ev.code === "plan_no_fit") out.push(t("parts.nextSeed"));
      break;
    case "plan_failed":
      out.push(t(p.manual ? "parts.failedManual" : `parts.failed_${p.reason ?? "check"}`));
      break;
    case "own_title_checked":
      out.push(
        p.volume != null
          ? t("parts.keywordVolume", { keyword: p.keyword, volume: p.volume })
          : t("parts.keywordNoData", { keyword: p.keyword }),
      );
      break;
    case "article_ready":
      out.push(t("parts.checksPassed"));
      out.push(
        p.manual || !p.dueAt
          ? t("parts.waitsForYou")
          : t("parts.autoPublish", {
              date: format.dateTime(new Date(p.dueAt), {
                weekday: "short",
                day: "numeric",
                month: "short",
              }),
            }),
      );
      break;
    case "article_swapped":
      // A duplicate is a fact about the customer's site; a failed check is ours.
      if (p.duplicate) out.push(t("parts.duplicate"));
      else if (isAdmin) out.push(t(p.technical ? "parts.technicalFailed" : "parts.qualityFailed"));
      if (p.written) out.push(t("parts.writtenInstead", { title: p.written }));
      if (p.toReserve) out.push(t("parts.backToReserve"));
      if (p.slot)
        out.push(
          t("parts.slotOpen", {
            date: format.dateTime(new Date(p.slot), {
              weekday: "short",
              day: "numeric",
              month: "short",
            }),
          }),
        );
      if (!p.written && !p.toReserve && !p.slot && !p.duplicate) out.push(t("parts.restAsPlanned"));
      break;
    case "topic_moved_late":
      out.push(
        t("parts.movedLate", {
          date: format.dateTime(new Date(p.date), {
            weekday: "short",
            day: "numeric",
            month: "short",
          }),
        }),
      );
      break;
    case "revision_done":
      out.push(t(p.pending ? "parts.revisionPending" : "parts.revisionReady"));
      break;
    case "article_writing_now":
      // The first article (D125) is the app's own; "Napisz teraz" names who.
      out.push(p.first ? t("parts.firstInstant") : t("article_writing_now.detail", p));
      break;
    case "article_tk_repaired":
      out.push(t(p.approved === false ? "parts.tkRepairedManual" : "parts.tkRepaired"));
      break;
    case "article_wp_edited":
      out.push(t("parts.wpEdited"));
      if (p.unsent) out.push(t("parts.wpEditedUnsent"));
      break;
    case "article_wp_status":
      out.push(t(p.live ? "parts.wpLive" : p.held ? "parts.wpHeld" : "parts.wpOff"));
      break;
    case "article_index_problem":
      for (const code of Array.isArray(p.problems) ? p.problems : []) {
        if (t.has(`parts.index_${code}`))
          out.push(t(`parts.index_${code}`, { status: p.status ?? "" }));
      }
      out.push(t("parts.indexWhatToDo"));
      break;
    case "headless_problem":
      for (const code of Array.isArray(p.problems) ? p.problems : []) {
        if (t.has(`parts.headless_${code}`))
          out.push(t(`parts.headless_${code}`, { wp: siteHostOf(p.wpUrl) }));
      }
      out.push(t("parts.headlessWhatToDo"));
      break;
    default:
      out.push(t(`${ev.code}.detail`, p));
  }
  return out.join(" ");
}

export function titleOf(t, ev) {
  const p = ev.params ?? {};
  if (ev.code === "plan_failed")
    return p.manual
      ? t("plan_failed.titleManual", { title: p.title ?? "" })
      : t("plan_failed.title", { seed: p.seed ?? "" });
  if (ev.code === "plan_done")
    return t("plan_done.title", { count: p.planned ?? 0, seed: p.seed ?? "" });
  if (ev.code === "article_wp_status")
    return t(
      p.live
        ? "article_wp_status.titleLive"
        : p.held
          ? "article_wp_status.titleHeld"
          : "article_wp_status.titleOff",
      p,
    );
  return t(`${ev.code}.title`, p);
}

export function hrefOf(siteId, ev) {
  // The ended article isn't in the customer's lists (J.1): its topic is.
  if (ev.code === "article_swapped") {
    const p = ev.params ?? {};
    return `/app/sites/${siteId}/calendar${p.toReserve && !p.slot ? "?tab=reserve" : ""}`;
  }
  if (ev.articleId) return `/app/sites/${siteId}/articles/${ev.articleId}`;
  if (ev.calendarItemId) return `/app/sites/${siteId}/calendar/${ev.calendarItemId}`;
  if (ev.code === "brief_ready") return `/app/sites/${siteId}/brief`;
  // The calendar lists materials waiting for a pick (a discarded one is gone).
  if (ev.code === "material_ready") return `/app/sites/${siteId}/calendar`;
  if (ev.code === "headless_problem" || ev.code === "headless_ok")
    return `/app/sites/${siteId}/settings`;
  if (ev.code === "google_connected") return `/app/sites/${siteId}/results`;
  if (ev.code === "google_reconnect") return `/app/sites/${siteId}/connections/search-console`;
  if (ev.code === "ga_reconnect") return `/app/sites/${siteId}/connections/analytics`;
  if (ev.code === "ga_connected") return `/app/sites/${siteId}/analytics`;
  if (ev.code === "site_offline" || ev.code === "site_online")
    return `/app/sites/${siteId}/connections/wordpress`;
  return null;
}

// Dot per entry (F44), StatusDot tones: green for work that landed, amber
// for a problem on the customer's side or something waiting for them, red
// for work of ours that failed, grey for routine moves we handled.
const TONES = {
  brief_ready: "ok",
  plan_done: "ok",
  own_title_checked: "ok",
  material_ready: "ok",
  article_ready: "ok",
  revision_done: "ok",
  article_published: "ok",
  article_updated: "ok",
  article_tk_repaired: "ok",
  article_index_ok: "ok",
  headless_ok: "ok",
  google_connected: "ok",
  ga_connected: "ok",
  site_online: "ok",
  article_approved: "ok",
  article_writing_now: "ok",
  review_approved: "ok",
  site_offline: "check",
  consent_waiting: "check",
  consent_refused: "check",
  review_comment: "check",
  article_tk_waiting: "check",
  article_index_problem: "check",
  headless_problem: "check",
  google_reconnect: "check",
  ga_reconnect: "check",
  plan_failed: "bad",
  revision_failed: "bad",
};

export function toneOf(ev) {
  if (ev.code === "article_wp_status") return ev.params?.live ? "ok" : "check";
  return TONES[ev.code] ?? "empty";
}

/** "https://wp.example.pl/x" → "wp.example.pl". */
function siteHostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}
