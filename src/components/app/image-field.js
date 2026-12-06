"use client";
// The editor's "Obraz" panel (M5 step 4d): the featured image with its alt
// text, and "Zmień zdjęcie": a Pixabay search (a job the panel polls, or
// the 24 h cache at once) or the customer's own upload. A pick only changes
// the form; the editor's "Zapisz" puts it on the article.
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ImagePlus, Search, X } from "lucide-react";
import {
  imagePickAction,
  imageSearchAction,
  imageStatusAction,
  imageUploadAction,
} from "@/app/app/sites/article-actions.js";
import { Button, Spinner, ui } from "@/components/ui.js";

const ALT_MAX = 125;
const UPLOAD_MAX = 10 * 1024 * 1024;
const POLL_MS = 1500;
const POLL_TRIES = 40; // about a minute
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function ImageField({ siteId, articleId, image, wpImage, query, form, setForm, editable }) {
  const t = useTranslations("Editor");
  const [preview, setPreview] = useState(image);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState(query ?? "");
  const [search, setSearch] = useState(null); // { requestId, hits }
  const [busy, setBusy] = useState(null); // "search" | "upload" | pixabay id
  const [error, setError] = useState(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const picked = form.featuredMediaId && form.featuredMediaId !== image?.id;
  const altEmpty = Boolean(form.featuredMediaId) && !form.imageAlt.trim();

  /** Follow a queued request until it is done or failed. */
  async function follow(res) {
    let cur = res;
    for (let tries = 0; cur.ok && cur.status === "queued"; tries += 1) {
      if (!alive.current) return null;
      if (tries >= POLL_TRIES) return { ok: false, error: "slow" };
      await wait(POLL_MS);
      cur = await imageStatusAction({ siteId, requestId: res.requestId });
    }
    if (cur.ok && cur.status === "failed") return { ok: false, error: "image_failed" };
    return cur;
  }

  const showError = (code) =>
    setError(
      code === "slow"
        ? t("image.slow")
        : t.has(`errors.${code}`)
          ? t(`errors.${code}`)
          : t("errors.generic"),
    );

  function choose(media) {
    setPreview(media);
    setForm((f) => ({
      ...f,
      featuredMediaId: media.id,
      imageAlt: f.imageAlt.trim() ? f.imageAlt : media.altText,
    }));
    setOpen(false);
  }

  async function runSearch(e) {
    e.preventDefault();
    if (busy) return;
    setBusy("search");
    setError(null);
    setSearch(null);
    try {
      const res = await follow(await imageSearchAction({ siteId, articleId, query: q }));
      if (!res) return;
      if (!res.ok) showError(res.error);
      else setSearch({ requestId: res.requestId, hits: res.hits ?? [] });
    } catch {
      showError("generic");
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  async function pick(hit) {
    if (busy) return;
    setBusy(hit.id);
    setError(null);
    try {
      const res = await follow(
        await imagePickAction({
          siteId,
          articleId,
          searchRequestId: search.requestId,
          pixabayId: hit.id,
        }),
      );
      if (!res) return;
      if (!res.ok) showError(res.error);
      else choose(res.media);
    } catch {
      showError("generic");
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  async function upload(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || busy) return;
    if (file.size > UPLOAD_MAX) return showError("too_large");
    setBusy("upload");
    setError(null);
    try {
      const data = new FormData();
      data.set("siteId", siteId);
      data.set("articleId", articleId);
      data.set("file", file);
      const res = await imageUploadAction(data);
      if (!alive.current) return;
      if (!res.ok) showError(res.error);
      else choose(res.media);
    } catch {
      showError("generic");
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  return (
    <div className="grid gap-3">
      {preview ? (
        // eslint-disable-next-line @next/next/no-img-element -- private, auth-checked file
        <img
          src={preview.url}
          alt={form.imageAlt || t("image.previewAlt")}
          width={preview.width ?? undefined}
          height={preview.height ?? undefined}
          className="aspect-[1.91/1] w-full rounded-md object-cover"
        />
      ) : (
        <p className="text-muted text-sm">
          {wpImage && !form.featuredMediaId ? t("image.wordpress") : t("image.none")}
        </p>
      )}
      {picked ? <p className="text-warn text-xs font-medium">{t("image.pickedNote")}</p> : null}

      {form.featuredMediaId ? (
        <div className="grid gap-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <label htmlFor="editor-image-alt" className="text-[0.8125rem] font-semibold">
              {t("image.altLabel")}
            </label>
            <span
              className={`text-xs tabular-nums ${altEmpty ? "text-warn font-semibold" : "text-muted"}`}
            >
              {t("counter", { count: form.imageAlt.length, max: ALT_MAX })}
            </span>
          </div>
          <textarea
            id="editor-image-alt"
            rows={2}
            maxLength={ALT_MAX}
            value={form.imageAlt}
            aria-invalid={altEmpty || undefined}
            aria-describedby="editor-image-alt-hint"
            onChange={(e) =>
              setForm((f) => ({ ...f, imageAlt: e.target.value.replace(/\n/g, " ") }))
            }
            className={ui.textarea}
          />
          <p id="editor-image-alt-hint" className="text-muted text-xs">
            {altEmpty ? t("image.altRequired") : t("image.altHint")}
          </p>
        </div>
      ) : null}

      {editable && !open ? (
        <button
          type="button"
          className={`${ui.small} justify-self-start`}
          onClick={() => setOpen(true)}
        >
          <ImagePlus className="size-4" aria-hidden="true" />
          {t("image.change")}
        </button>
      ) : null}

      {editable && open ? (
        <div className="border-line grid gap-3 border-t pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[0.8125rem] font-semibold">{t("image.change")}</span>
            <button
              type="button"
              className="text-muted hover:text-ink inline-flex size-7 items-center justify-center rounded-md"
              aria-label={t("image.close")}
              onClick={() => setOpen(false)}
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
          {/* Not a <form>: the panel sits inside the editor's fieldset. */}
          <div className="flex gap-2" role="search">
            <label htmlFor="editor-image-q" className="sr-only">
              {t("image.searchLabel")}
            </label>
            <input
              id="editor-image-q"
              type="search"
              className={ui.input}
              value={q}
              maxLength={100}
              placeholder={t("image.searchPlaceholder")}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") runSearch(e);
              }}
            />
            <Button
              type="button"
              variant="secondary"
              onClick={runSearch}
              loading={busy === "search"}
              disabled={Boolean(busy) || !q.trim()}
              aria-label={t("image.search")}
            >
              {busy === "search" ? null : <Search className="size-4" aria-hidden="true" />}
            </Button>
          </div>

          <div aria-live="polite" className="grid gap-2">
            {busy === "search" ? (
              <p className="text-muted flex items-center gap-2 text-xs">
                <Spinner /> {t("image.searching")}
              </p>
            ) : null}
            {typeof busy === "number" ? (
              <p className="text-muted flex items-center gap-2 text-xs">
                <Spinner /> {t("image.picking")}
              </p>
            ) : null}
            {busy === "upload" ? (
              <p className="text-muted flex items-center gap-2 text-xs">
                <Spinner /> {t("image.uploading")}
              </p>
            ) : null}
            {error ? (
              <p className="text-bad text-xs" role="alert">
                {error}
              </p>
            ) : null}
            {search && !search.hits.length ? (
              <p className="text-muted text-xs">{t("image.noResults")}</p>
            ) : null}
          </div>

          {search?.hits.length ? (
            <>
              <ul
                className="grid max-h-80 grid-cols-2 gap-2 overflow-y-auto"
                aria-label={t("image.results")}
              >
                {search.hits.map((hit) => (
                  <li key={hit.id}>
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={() => pick(hit)}
                      aria-label={t("image.pick", { tags: hit.tags })}
                      className="focus-visible:ring-accent relative block w-full overflow-hidden rounded-md outline-none hover:opacity-90 focus-visible:ring-2 disabled:opacity-60"
                    >
                      {/* Pixabay allows its URLs for showing search results only;
                          a pick is downloaded and stored by us. */}
                      {/* eslint-disable-next-line @next/next/no-img-element -- temporary search result */}
                      <img
                        src={hit.previewUrl}
                        alt=""
                        loading="lazy"
                        className="aspect-[3/2] w-full object-cover"
                      />
                      {busy === hit.id ? (
                        <span className="bg-surface/70 absolute inset-0 flex items-center justify-center">
                          <Spinner />
                        </span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
              <p className="text-muted text-xs">
                {t("image.credit")}{" "}
                <a
                  href="https://pixabay.com/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline underline-offset-2"
                >
                  {t("image.creditLink")}
                </a>
              </p>
            </>
          ) : null}

          <div className="grid gap-1">
            <label
              className={`${ui.small} cursor-pointer justify-self-start ${busy ? "pointer-events-none opacity-50" : ""}`}
            >
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/avif,image/gif"
                className="sr-only"
                onChange={upload}
                disabled={Boolean(busy)}
              />
              {t("image.upload")}
            </label>
            <p className="text-muted text-xs">{t("image.uploadHint")}</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
