"use client";
// Small client pieces of the onboarding screens (M3).
import { useActionState, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  addAuthorAction,
  adminAddSiteAction,
  approveBriefAction,
  createAuthorAction,
  saveGuidelinesAction,
  startBriefAction,
  updateAuthorAction,
} from "@/app/app/sites/brief-actions.js";
import { authorReviewAction } from "@/app/app/sites/review-link-actions.js";
import { Result } from "./brief-field.js";
import { AuthorReviewFields, useReviewErrorText } from "./review-link-forms.js";
import { Button, Pill, ui } from "@/components/ui.js";
import { ActionMenu, MenuSeparator, SidePanel, useCloseSidePanel } from "@/components/ui-client.js";

const input = ui.input;
const primary = ui.primary;
const linkButton = ui.link;

/** "Utwórz profil firmy" or "Odczytaj stronę ponownie". */
export function StartBriefButton({ siteId, label, confirm, asLink = false, disabled = false }) {
  const t = useTranslations("Brief");
  const [state, action, pending] = useActionState(startBriefAction, null);
  return (
    <form
      action={action}
      className="flex flex-wrap items-center gap-3"
      onSubmit={(e) => {
        if (confirm && !window.confirm(t("refreshConfirm"))) e.preventDefault();
      }}
    >
      <input type="hidden" name="siteId" value={siteId} />
      <input type="hidden" name="request" value="full" />
      {/* `asLink`: the quiet variant, a small outline button (it starts work,
          so not a text link, J.3). */}
      <button className={asLink ? ui.small : primary} disabled={pending || disabled}>
        {label}
      </button>
      <Result state={state} />
    </form>
  );
}

export function ApproveButton({ siteId, versionId }) {
  const t = useTranslations("Brief");
  const [state, action, pending] = useActionState(approveBriefAction, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="siteId" value={siteId} />
      <input type="hidden" name="versionId" value={versionId} />
      <button className={primary} disabled={pending}>
        {t("approve")}
      </button>
      <Result state={state} />
    </form>
  );
}

/**
 * `proposal`: the AI's draft (D57). It only fills the box; nothing is used
 * until the customer saves the form.
 */
export function GuidelinesForm({ siteId, value, proposal = null }) {
  const t = useTranslations("Brief");
  const tc = useTranslations("Common");
  const [state, action, pending] = useActionState(saveGuidelinesAction, null);
  const [used, setUsed] = useState(false);
  const box = useRef(null);
  const insertProposal = () => {
    const el = box.current;
    if (!el) return;
    el.value = el.value.trim() ? `${el.value.trim()}\n${proposal}` : proposal;
    el.focus();
    setUsed(true);
  };
  return (
    <form action={action} className="grid gap-2">
      <input type="hidden" name="siteId" value={siteId} />
      {proposal && !used ? (
        <div className="bg-neutral-soft grid gap-2 rounded-md p-3 text-sm">
          <p className="font-medium">{t("guidelines.proposalTitle")}</p>
          <p className="whitespace-pre-line">{proposal}</p>
          <p className="text-muted">{t("guidelines.proposalLead")}</p>
          <div>
            <button type="button" className={ui.small} onClick={insertProposal}>
              {t("guidelines.useProposal")}
            </button>
          </div>
        </div>
      ) : null}
      {used ? <p className="text-muted text-sm">{t("guidelines.proposalUsed")}</p> : null}
      <textarea
        ref={box}
        name="guidelines"
        className={ui.textarea}
        rows={4}
        maxLength={5000}
        defaultValue={value ?? ""}
      />
      <div className="flex flex-wrap items-center gap-3 pt-2">
        <button className={ui.secondary} disabled={pending}>
          {tc("save")}
        </button>
        <Result state={state} />
      </div>
    </form>
  );
}

function AuthorResult({ state }) {
  const t = useTranslations("Authors");
  if (state?.error) {
    const key = t.has(`errors.${state.error}`) ? `errors.${state.error}` : "errors.generic";
    return <span className="text-bad text-sm">{t(key)}</span>;
  }
  if (state?.ok) return <span className="text-ok text-sm">{t("saved")}</span>;
  return null;
}

/**
 * One author on Autorzy (F18): a row with the name, tags and what they know,
 * "Edytuj" opening the fields in a side panel, and the "⋯" menu for
 * "Ustaw jako domyślnego", "Wyłącz" and, for a failed account, "Usuń"
 * (destructive last, after a rule). `children`: status lines from the
 * server (account being created, failed, filled by us).
 */
export function AuthorCard({ siteId, author, review = false, children }) {
  const t = useTranslations("Authors");
  const [menuState, menuAction] = useActionState(updateAuthorAction, null);
  const menuItems = [];
  if (author.wpUserId && author.active && !author.isDefault) {
    menuItems.push(
      <button key="default" role="menuitem" name="intent" value="default" className={ui.menuItem}>
        {t("makeDefault")}
      </button>,
    );
  }
  if (author.wpUserId) {
    menuItems.push(
      <button
        key="active"
        role="menuitem"
        name="intent"
        value={author.active ? "deactivate" : "activate"}
        className={ui.menuItem}
      >
        {author.active ? t("deactivate") : t("activate")}
      </button>,
    );
  }
  if (author.wpState === "failed") {
    if (menuItems.length) menuItems.push(<MenuSeparator key="sep" />);
    menuItems.push(
      <button
        key="remove"
        role="menuitem"
        name="intent"
        value="remove"
        className={ui.menuItemDanger}
      >
        {t("remove")}
      </button>,
    );
  }
  const summary = [author.roleText, author.expertise.join(", ")].filter(Boolean).join(" · ");
  return (
    <div
      className={`border-line flex items-start gap-4 border-b py-4 ${author.active ? "" : "opacity-70"}`}
    >
      <div className="grid min-w-0 flex-1 gap-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h2 className="font-semibold">{author.name}</h2>
          {author.isDefault ? <Pill tone="info">{t("isDefault")}</Pill> : null}
          {!author.active ? <Pill>{t("inactive")}</Pill> : null}
          {review && author.consentRequired ? <Pill>{t("consentBadge")}</Pill> : null}
        </div>
        <p className="text-muted line-clamp-2 text-sm">{summary || t("noExpertise")}</p>
        {children}
        {menuState?.error ? (
          <p className="text-bad text-sm">
            {t(t.has(`errors.${menuState.error}`) ? `errors.${menuState.error}` : "errors.generic")}
          </p>
        ) : null}
      </div>
      <div className="flex flex-none items-center gap-1">
        <SidePanel
          trigger={t("edit")}
          triggerVariant="small"
          title={author.name}
          description={t("editLead")}
          closeLabel={t("close")}
        >
          <AuthorForm siteId={siteId} author={author} review={review} />
        </SidePanel>
        {menuItems.length ? (
          <form action={menuAction}>
            <input type="hidden" name="siteId" value={siteId} />
            <input type="hidden" name="authorId" value={author.id} />
            <ActionMenu label={t("menu", { name: author.name })}>{menuItems}</ActionMenu>
          </form>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The author's fields in the side panel, then (Pro, linked author) the
 * review-link fields, all saved by one outline "Zapisz" (J.3). Closes the
 * panel once saved.
 */
function AuthorForm({ siteId, author, review }) {
  const t = useTranslations("Authors");
  const reviewError = useReviewErrorText();
  const close = useCloseSidePanel();
  const [state, action, pending] = useActionState(saveAuthorCard, null);
  const lastAt = useRef(null);
  useEffect(() => {
    if (!state?.ok || state === lastAt.current) return;
    lastAt.current = state;
    close();
  }, [state, close]);
  const error = state?.error
    ? state.scope === "review"
      ? reviewError(state.error)
      : t(t.has(`errors.${state.error}`) ? `errors.${state.error}` : "errors.generic")
    : null;
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="siteId" value={siteId} />
      <input type="hidden" name="authorId" value={author.id} />
      <input type="hidden" name="intent" value="save" />
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("role")}</span>
        <input
          name="roleText"
          className={input}
          maxLength={250}
          defaultValue={author.roleText ?? ""}
        />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("expertise")}</span>
        <textarea
          name="expertise"
          className={ui.textarea}
          rows={4}
          defaultValue={author.expertise.join("\n")}
        />
        <span className="text-muted text-xs">{t("expertiseHint")}</span>
      </label>
      {author.wpUserId ? (
        <label className="grid gap-1 text-sm">
          <span className="font-medium">{t("bio")}</span>
          <textarea
            name="bio"
            className={ui.textarea}
            rows={3}
            maxLength={2000}
            defaultValue={author.wpBio ?? ""}
          />
          <span className="text-muted text-xs">{t("bioHint")}</span>
        </label>
      ) : null}
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("style")}</span>
        <textarea
          name="styleNotes"
          className={ui.textarea}
          rows={2}
          maxLength={2000}
          defaultValue={author.styleNotes ?? ""}
        />
      </label>
      {review && author.wpUserId ? (
        <AuthorReviewFields
          author={author}
          pending={pending}
          error={state?.scope === "review" ? state.error : null}
        />
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Button variant="secondary" loading={pending}>
          {t("save")}
        </Button>
        <span aria-live="polite" className="text-sm">
          {error ? <span className="text-bad">{error}</span> : null}
        </span>
      </div>
    </form>
  );
}

/**
 * The card's one action: the author's fields, then (Pro, linked author) the
 * review-link fields. Menu intents (default, activate, remove) only call the
 * author action, which ignores the fields for them.
 */
async function saveAuthorCard(prev, formData) {
  const intent = String(formData.get("intent") ?? "save");
  const first = await updateAuthorAction(prev, formData);
  if (!first?.ok || intent !== "save" || !formData.has("reviewEmail")) return first;
  const second = await authorReviewAction(prev, formData);
  return second?.ok ? second : { ...second, scope: "review" };
}

/** `back`: after adding, go back to the author list (the /authors/new page, D153). */
export function AddAuthorButton({ siteId, wpUserId, back = false }) {
  const t = useTranslations("Authors");
  const [state, action, pending] = useActionState(addAuthorAction, null);
  return (
    <form action={action} className="flex items-center gap-3">
      <input type="hidden" name="siteId" value={siteId} />
      <input type="hidden" name="wpUserId" value={wpUserId} />
      {back ? <input type="hidden" name="back" value="list" /> : null}
      {/* A state change, so a small outline button, not a link (J.3). */}
      <button className={ui.small} disabled={pending}>
        {t("add.button")}
      </button>
      {state?.error ? <AuthorResult state={state} /> : null}
    </form>
  );
}

export function AdminAddSiteForm() {
  const t = useTranslations("Sites.adminAdd");
  const [state, action, pending] = useActionState(adminAddSiteAction, null);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <label className="grid flex-1 gap-1 text-sm">
        <span className="font-medium">{t("url")}</span>
        <input name="url" type="url" required placeholder="https://" className={input} />
      </label>
      <button className={primary} disabled={pending}>
        {t("submit")}
      </button>
      {state?.error ? <span className="text-bad text-sm">{t(`errors.${state.error}`)}</span> : null}
    </form>
  );
}

/** "Dodaj nowego autora": the plugin creates the WordPress account (D47). */
/**
 * `reviewLinks`: the plan has review links (Pro): the e-mail is for them,
 * with "Może akceptować" and a separate WordPress login choice.
 */
export function NewAuthorForm({ siteId, reviewLinks = false, back = false }) {
  const t = useTranslations("Authors");
  const [state, action, pending] = useActionState(createAuthorAction, null);
  return (
    <form action={action} className="grid gap-3" key={state?.ok ? "done" : "form"}>
      <input type="hidden" name="siteId" value={siteId} />
      {back ? <input type="hidden" name="back" value="list" /> : null}
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("new.name")}</span>
        <input name="name" className={input} required minLength={2} maxLength={120} />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("role")}</span>
        <input name="roleText" className={input} maxLength={250} />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("expertise")}</span>
        <textarea name="expertise" className={ui.textarea} rows={3} />
        <span className="text-muted text-xs">{t("expertiseHint")}</span>
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("bio")}</span>
        <textarea name="bio" className={ui.textarea} rows={3} maxLength={2000} />
        <span className="text-muted text-xs">{t("bioHint")}</span>
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("new.email")}</span>
        <input
          name="email"
          type="email"
          className={input}
          maxLength={254}
          aria-invalid={
            ["bad_email", "login_needs_email", "consent_needs_email"].includes(state?.error) ||
            undefined
          }
        />
        <span className="text-muted text-xs">
          {reviewLinks ? t("new.emailHintReview") : t("new.emailHint")}
        </span>
      </label>
      {reviewLinks ? (
        <>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="reviewCanApprove" className={`${ui.checkbox} mt-0.5`} />
            <span>
              {t("new.canApprove")}
              <span className="text-muted block text-xs">{t("new.canApproveHint")}</span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="consentRequired" className={`${ui.checkbox} mt-0.5`} />
            <span>
              {t("new.consent")}
              <span className="text-muted block text-xs">{t("new.consentHint")}</span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="wpLogin" className={`${ui.checkbox} mt-0.5`} />
            <span>
              {t("new.wpLogin")}
              <span className="text-muted block text-xs">{t("new.wpLoginHint")}</span>
            </span>
          </label>
        </>
      ) : (
        <p className="text-muted text-xs">{t("new.reviewPro")}</p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button className={primary} disabled={pending}>
          {t("new.submit")}
        </button>
        {state?.ok ? (
          <span className="text-ok text-sm">{t("new.queued")}</span>
        ) : (
          <AuthorResult state={state} />
        )}
      </div>
    </form>
  );
}
