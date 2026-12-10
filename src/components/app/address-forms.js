"use client";
// Ustawienia → "Adres strony i WordPressa" (D137).
import { Fragment, useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  headlessCheckAction,
  postsFolderAction,
  publicUrlAction,
} from "@/app/app/sites/address-actions.js";
import { ui } from "@/components/ui.js";

export function PublicUrlForm({ siteId, url }) {
  const t = useTranslations("Settings.address");
  const [state, action, pending] = useActionState(publicUrlAction, null);
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="siteId" value={siteId} />
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("public")}</span>
        <input
          name="url"
          type="url"
          defaultValue={url}
          required
          className={ui.input}
          disabled={pending}
          aria-invalid={state?.error ? true : undefined}
        />
        <span className="text-muted text-xs">{t("publicHint")}</span>
      </label>
      <div className="flex flex-wrap items-center gap-3 pt-2">
        <button className={ui.secondary} disabled={pending}>
          {t("save")}
        </button>
        <div aria-live="polite">
          {state?.error ? (
            <span role="alert" className="text-bad text-sm">
              {t.has(`errors.${state.error}`) ? t(`errors.${state.error}`) : t("errors.generic")}
            </span>
          ) : state?.message ? (
            <span role="status" className="text-ok text-sm">
              {t(state.message)}
            </span>
          ) : null}
        </div>
      </div>
    </form>
  );
}

/**
 * D156: the folder the public site serves articles under, with a preview of
 * a real article's address. `base`: the public address without a trailing
 * slash; `samePath`: that article's address with WordPress's own path.
 */
export function PostsFolderForm({ siteId, base, folder, slash, slug, samePath, state: known }) {
  const t = useTranslations("Settings.address.posts");
  const te = useTranslations("Settings.address");
  const [value, setValue] = useState(folder);
  const [state, action, pending] = useActionState(postsFolderAction, null);
  const clean = value.trim().replace(/^\/+|\/+$/g, "");
  const preview = clean ? `${base}/${clean}/${slug}${slash ? "/" : ""}` : samePath;
  return (
    <form action={action} className="grid gap-2">
      <input type="hidden" name="siteId" value={siteId} />
      <label className="grid gap-1 text-sm" htmlFor={`posts-folder-${siteId}`}>
        <span className="font-medium">{t("label")}</span>
      </label>
      {/* Prefix, field and suffix on one row; a long address is cut, not
          wrapped above the field (F21). */}
      <div className="flex min-w-0 items-center gap-1 text-sm">
        <span className="text-muted min-w-0 truncate" title={`${base}/`}>
          {base.replace(/^https?:\/\//, "")}/
        </span>
        <input
          id={`posts-folder-${siteId}`}
          name="folder"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={t("placeholder")}
          className={`${ui.input} max-w-40 flex-none`}
          disabled={pending}
          aria-invalid={state?.error ? true : undefined}
          aria-describedby={`posts-folder-hint-${siteId}`}
        />
        <span className="text-muted flex-none max-sm:hidden">/{t("slug")}</span>
      </div>
      <p className="text-sm">
        {t("preview")} {preview ? <BreakAfterSlash text={preview} /> : "—"}
      </p>
      <p id={`posts-folder-hint-${siteId}`} className="text-muted text-xs">
        {t(`hint.${known}`)}
      </p>
      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button className={ui.secondary} disabled={pending}>
          {t("save")}
        </button>
        <div aria-live="polite">
          {state?.error ? (
            <span role="alert" className="text-bad text-sm">
              {te.has(`errors.${state.error}`) ? te(`errors.${state.error}`) : te("errors.generic")}
            </span>
          ) : state?.message ? (
            <span role="status" className="text-ok text-sm">
              {t("saved")}
            </span>
          ) : null}
        </div>
      </div>
    </form>
  );
}

/** "Sprawdź teraz"; after queuing, the page refreshes for a minute to show the result. */
export function HeadlessCheckButton({ siteId }) {
  const t = useTranslations("Settings.address.check");
  const router = useRouter();
  const [state, action, pending] = useActionState(headlessCheckAction, null);
  useEffect(() => {
    if (state?.outcome !== "queued") return undefined;
    const timer = setInterval(() => router.refresh(), 5_000);
    const stop = setTimeout(() => clearInterval(timer), 60_000);
    return () => {
      clearInterval(timer);
      clearTimeout(stop);
    };
  }, [state, router]);
  return (
    <form action={action} className="grid justify-items-start gap-1.5">
      <input type="hidden" name="siteId" value={siteId} />
      {/* Starts a check: a button, not a text link (J.3). */}
      <button disabled={pending} className={ui.small}>
        {t("now")}
      </button>
      <p role="status" className="text-muted text-xs">
        {state?.outcome === "queued"
          ? t("queued")
          : state?.outcome === "too_soon"
            ? t("tooSoon")
            : null}
      </p>
    </form>
  );
}

/** An address that may break only after a "/", never mid-word (F21). */
function BreakAfterSlash({ text }) {
  const parts = String(text).split("/");
  return (
    <span className="break-words">
      {parts.map((p, i) => (
        <Fragment key={i}>
          {/* nowrap: a hyphen ("czym-jest") is no place to break. */}
          <span className="whitespace-nowrap">{p}</span>
          {i < parts.length - 1 ? (
            <>
              /<wbr />
            </>
          ) : null}
        </Fragment>
      ))}
    </span>
  );
}
