"use client";
// Small client pieces of the onboarding screens (M3).
import { useActionState, useRef, useState } from "react";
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
import { Result } from "./brief-field.js";
import { ui } from "@/components/ui.js";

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
            <button type="button" className={linkButton} onClick={insertProposal}>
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

export function AuthorForm({ siteId, author }) {
  const t = useTranslations("Authors");
  const [state, action, pending] = useActionState(updateAuthorAction, null);
  return (
    <form action={action} className="grid gap-3">
      <input type="hidden" name="siteId" value={siteId} />
      <input type="hidden" name="authorId" value={author.id} />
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
      <div className="flex flex-wrap items-center gap-4">
        <button name="intent" value="save" className={primary} disabled={pending}>
          {t("save")}
        </button>
        {author.wpUserId && author.active && !author.isDefault ? (
          <button name="intent" value="default" className={linkButton} disabled={pending}>
            {t("makeDefault")}
          </button>
        ) : null}
        {author.wpUserId ? (
          <button
            name="intent"
            value={author.active ? "deactivate" : "activate"}
            className={linkButton}
            disabled={pending}
          >
            {author.active ? t("deactivate") : t("activate")}
          </button>
        ) : null}
        {author.wpState === "failed" ? (
          <button
            name="intent"
            value="remove"
            className={`${linkButton} text-bad`}
            disabled={pending}
          >
            {t("remove")}
          </button>
        ) : null}
        <AuthorResult state={state} />
      </div>
    </form>
  );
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
