// "Opinie" on the review screen (D108, D124): comments from review links
// (waiting first, then handled), the links sent with their state, and
// "Wyślij do autora". Pro only: Starter sees a short "w planie Pro" note.
import { getFormatter, getTranslations } from "next-intl/server";
import { Checked, Panel, Pill, TextLink } from "@/components/ui.js";
import {
  CommentActions,
  RevokeLinkButton,
  SendReviewLinkForm,
} from "@/components/app/review-link-forms.js";
import { listReviewLinks } from "@/lib/review-links.js";
import { REVISABLE } from "@/lib/articles/revision.js";

const STATE_TONE = { open: "info", expired: "neutral", closed: "neutral" };

export async function ReviewLinksPanel({ site, articleId, versionId }) {
  const data = await listReviewLinks({ siteId: site.id, articleId });
  if (!data) return null;
  const t = await getTranslations("ReviewLinks");
  const format = await getFormatter();
  const when = (d) =>
    format.dateTime(d, {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: site.timezone,
    });
  const day = (d) => format.dateTime(d, { day: "numeric", month: "long", timeZone: site.timezone });
  const waiting = data.comments.filter((c) => !c.handledAt);
  const handled = data.comments.filter((c) => c.handledAt);
  // Published with no links or comments: nothing to do here, so the panel
  // makes way for Statystyki (F23).
  if (data.status === "published" && !data.links.length && !data.comments.length) return null;
  // Nothing to show on Starter without history: one quiet line.
  if (!data.allowed && !data.links.length && !data.comments.length) {
    return (
      <Panel title={t("title")}>
        <p className="text-muted text-sm">{t("locked")}</p>
      </Panel>
    );
  }
  const canRevise = REVISABLE.includes(data.status);

  return (
    <Panel
      title={t("title")}
      context={waiting.length ? t("waitingCount", { count: waiting.length }) : null}
      className={waiting.length ? "border-warn/40" : undefined}
    >
      {data.approvedBy ? (
        <Checked className="text-sm">{t("approvedBy", { name: data.approvedBy })}</Checked>
      ) : null}

      {waiting.length ? (
        <ul className="grid gap-3">
          {waiting.map((c) => (
            <li key={c.id} className="bg-warn-soft/50 grid gap-1.5 rounded-md p-3">
              {c.refusal ? (
                <Pill tone="warn" className="justify-self-start">
                  {t("comments.refusal")}
                </Pill>
              ) : null}
              <p className="text-muted text-xs">
                {t("comments.meta", { name: c.name, date: when(c.createdAt) })}
                {c.versionNo ? ` · ${t("comments.version", { no: c.versionNo })}` : ""}
              </p>
              <p className="text-sm whitespace-pre-line">{c.body}</p>
              <CommentActions
                siteId={site.id}
                commentId={c.id}
                versionId={versionId}
                canRevise={canRevise}
              />
            </li>
          ))}
          {canRevise ? <li className="text-muted text-xs">{t("comments.revisionHint")}</li> : null}
        </ul>
      ) : null}

      {handled.length ? (
        <details>
          <summary className="cursor-pointer text-sm">
            {t("comments.handled", { count: handled.length })}
          </summary>
          <ul className="mt-2 grid gap-3">
            {handled.map((c) => (
              <li key={c.id} className="grid gap-1">
                <p className="text-muted text-xs">
                  {t("comments.meta", { name: c.name, date: when(c.createdAt) })}
                </p>
                <p className="text-muted text-sm whitespace-pre-line">{c.body}</p>
                <Pill tone="ok" className="justify-self-start">
                  {t(`comments.state.${c.handledKind}`)}
                </Pill>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {data.links.length ? (
        <ul className="border-line grid gap-2.5 border-t pt-3">
          {data.links.map((l) => (
            <li key={l.id} className="grid gap-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">{l.name}</span>
                <Pill tone={l.approvedAt ? "ok" : (STATE_TONE[l.state] ?? "neutral")}>
                  {l.approvedAt ? t("links.state.approved") : t(`links.state.${l.state}`)}
                </Pill>
              </div>
              <p className="text-muted text-xs">
                {[
                  l.email ?? t("links.noEmail"),
                  l.canApprove ? t("links.canApprove") : null,
                  l.state === "open" ? t("links.until", { date: day(l.expiresAt) }) : null,
                  l.lastViewedAt
                    ? t("links.viewed", { date: when(l.lastViewedAt) })
                    : t("links.notViewed"),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {l.state === "open" || l.state === "expired" ? (
                <RevokeLinkButton siteId={site.id} linkId={l.id} name={l.name} />
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {data.canSend ? (
        <SendReviewLinkForm
          siteId={site.id}
          articleId={articleId}
          mode={data.mode}
          author={data.author}
        />
      ) : data.allowed ? (
        <p className="text-muted text-xs">{t("send.notNow")}</p>
      ) : (
        <p className="text-muted text-xs">{t("locked")}</p>
      )}
      {data.allowed && data.mode === "authors" && !data.author ? (
        <TextLink href={`/app/sites/${site.id}/settings`} className="justify-self-start text-xs">
          {t("send.toSettings")}
        </TextLink>
      ) : null}
    </Panel>
  );
}
