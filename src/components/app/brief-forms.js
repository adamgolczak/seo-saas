"use client";
// Small client pieces of the onboarding screens (M3).
import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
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

const input =
  "w-full rounded-md border border-neutral-300 bg-transparent px-3 py-2 text-base outline-none focus:border-neutral-500 dark:border-neutral-700";
const primary =
  "rounded-md bg-neutral-900 px-4 py-2 font-medium text-white disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900";
const linkButton = "text-sm underline underline-offset-4 disabled:opacity-50";

/** Re-render the page every few seconds while a run is working. */
export function AutoRefresh({ active, everyMs = 3000 }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return undefined;
    const id = setInterval(() => router.refresh(), everyMs);
    return () => clearInterval(id);
  }, [active, everyMs, router]);
  return null;
}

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
      <button className={asLink ? linkButton : primary} disabled={pending || disabled}>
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
        <div className="grid gap-2 rounded-md bg-neutral-100 p-3 text-sm dark:bg-neutral-900">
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
        className={input}
        rows={4}
        maxLength={5000}
        defaultValue={value ?? ""}
      />
      <div className="flex flex-wrap items-center gap-3">
        <button className={primary} disabled={pending}>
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
    return <span className="text-sm text-red-600">{t(key)}</span>;
  }
  if (state?.ok)
    return <span className="text-sm text-green-700 dark:text-green-400">{t("saved")}</span>;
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
          className={input}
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
            className={input}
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
          className={input}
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
            className={`${linkButton} text-red-700 dark:text-red-300`}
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

export function AddAuthorButton({ siteId, wpUserId }) {
  const t = useTranslations("Authors");
  const [state, action, pending] = useActionState(addAuthorAction, null);
  return (
    <form action={action} className="flex items-center gap-3">
      <input type="hidden" name="siteId" value={siteId} />
      <input type="hidden" name="wpUserId" value={wpUserId} />
      <button className={linkButton} disabled={pending}>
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
      {state?.error ? (
        <span className="text-sm text-red-600">{t(`errors.${state.error}`)}</span>
      ) : null}
    </form>
  );
}

/** "Dodaj nowego autora": the plugin creates the WordPress account (D47). */
export function NewAuthorForm({ siteId }) {
  const t = useTranslations("Authors");
  const [state, action, pending] = useActionState(createAuthorAction, null);
  return (
    <form action={action} className="grid gap-3" key={state?.ok ? "done" : "form"}>
      <input type="hidden" name="siteId" value={siteId} />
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
        <textarea name="expertise" className={input} rows={3} />
        <span className="text-muted text-xs">{t("expertiseHint")}</span>
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("bio")}</span>
        <textarea name="bio" className={input} rows={3} maxLength={2000} />
        <span className="text-muted text-xs">{t("bioHint")}</span>
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("new.email")}</span>
        <input name="email" type="email" className={input} maxLength={254} />
        <span className="text-muted text-xs">{t("new.emailHint")}</span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button className={primary} disabled={pending}>
          {t("new.submit")}
        </button>
        {state?.ok ? (
          <span className="text-sm text-green-700 dark:text-green-400">{t("new.queued")}</span>
        ) : (
          <AuthorResult state={state} />
        )}
      </div>
    </form>
  );
}
