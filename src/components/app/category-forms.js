"use client";
// "Kategorie" screen forms (D142): add / edit a category, delete it, and
// the "Tylko moje kategorie" switch in Ustawienia.
import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  deleteCategoryAction,
  onlyOwnCategoriesAction,
  saveCategoryAction,
} from "@/app/app/sites/category-actions.js";
import { slugify } from "@/lib/articles/slug.js";
import { ui } from "@/components/ui.js";
import { ActionMenu } from "@/components/ui-client.js";
import { SaveStatus, useAutosave } from "@/components/app/autosave.js";

const NAME_MAX = 60;
const DESCRIPTION_MAX = 1000;

function Result({ state }) {
  const t = useTranslations("Categories");
  if (!state) return null;
  if (!state.ok) {
    return (
      <span role="alert" className="text-bad text-sm">
        {t.has(`errors.${state.error}`) ? t(`errors.${state.error}`) : t("errors.generic")}
      </span>
    );
  }
  return state.message ? <span className="text-ok text-sm">{t(state.message)}</span> : null;
}

/** Lint findings on the customer's text (warnings only, D22). */
function Warnings({ warnings }) {
  const t = useTranslations("Categories.warnings");
  if (!warnings?.length) return null;
  return (
    <ul className="text-warn grid list-disc gap-1 pl-5 text-sm">
      {warnings.map((w, i) => (
        <li key={i}>{t.has(w.key) ? t(w.key, w.values) : t("other", { text: w.values?.text })}</li>
      ))}
    </ul>
  );
}

/**
 * Add (no `category`) or edit form. `parents`: top-level categories a
 * category may be put under; `hasChildren`: this one has subcategories, so
 * it stays top level. `backHref` (the "Dodaj kategorię" page, D157): once a
 * new category is queued without warnings, go back to the list.
 */
export function CategoryForm({
  siteId,
  category = null,
  parents,
  hasChildren = false,
  onDone,
  backHref,
}) {
  const t = useTranslations("Categories");
  const router = useRouter();
  const [state, action, pending] = useActionState(saveCategoryAction, null);
  useEffect(() => {
    if (backHref && state?.ok && state.message === "queued" && !state.warnings?.length) {
      router.push(backHref);
    }
  }, [backHref, state, router]);
  const [name, setName] = useState(category?.name ?? "");
  const [slug, setSlug] = useState(category?.slug ?? "");
  const [slugTouched, setSlugTouched] = useState(Boolean(category));
  // A new category was queued: empty the form for the next one (the
  // warnings about the text just sent stay visible).
  const [doneAt, setDoneAt] = useState(null);
  if (!category && state?.ok && state.message === "queued" && state.at !== doneAt) {
    setDoneAt(state.at);
    setName("");
    setSlug("");
    setSlugTouched(false);
  }
  const shownSlug = slugTouched ? slug : slugify(name);
  const slugChanged = category && slugify(shownSlug) !== category.slug;
  const posts = category?.postCount ?? 0;
  const options = parents.filter((p) => p.wpTermId !== category?.wpTermId);

  return (
    <form
      action={action}
      className="grid gap-3"
      key={!category && state?.ok && state.message === "queued" ? `done-${state.at}` : "form"}
      onSubmit={(e) => {
        if (slugChanged && posts > 0 && !window.confirm(t("slugConfirm", { count: posts }))) {
          e.preventDefault();
        }
      }}
    >
      <input type="hidden" name="siteId" value={siteId} />
      {category ? <input type="hidden" name="wpTermId" value={category.wpTermId} /> : null}
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("name")}</span>
        <input
          name="name"
          className={ui.input}
          required
          maxLength={NAME_MAX}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("slug")}</span>
        <input
          name="slug"
          className={ui.input}
          maxLength={120}
          value={shownSlug}
          onChange={(e) => {
            setSlugTouched(true);
            setSlug(e.target.value);
          }}
          onBlur={() => setSlug(slugify(shownSlug))}
        />
        <span className="text-muted text-xs">{t("slugHint")}</span>
        {slugChanged && posts > 0 ? (
          <span className="text-warn text-xs">{t("slugWarning", { count: posts })}</span>
        ) : null}
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("description")}</span>
        <textarea
          name="description"
          className={ui.textarea}
          rows={3}
          maxLength={DESCRIPTION_MAX}
          defaultValue={category?.description ?? ""}
        />
        <span className="text-muted text-xs">{t("descriptionHint")}</span>
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("parent")}</span>
        {hasChildren ? (
          <>
            <input type="hidden" name="parent" value="0" />
            <span className="text-muted text-xs">{t("parentHasChildren")}</span>
          </>
        ) : (
          <select
            name="parent"
            className={ui.select}
            defaultValue={String(category?.parentWpTermId ?? 0)}
          >
            <option value="0">{t("parentNone")}</option>
            {options.map((p) => (
              <option key={p.wpTermId} value={p.wpTermId}>
                {p.name}
              </option>
            ))}
          </select>
        )}
      </label>
      <Warnings warnings={state?.warnings} />
      <div className="flex flex-wrap items-center gap-3">
        {/* Adding is the column's one action; editing a row keeps an
            outline Zapisz and a ghost Anuluj (J.3). */}
        <button className={category ? ui.secondary : ui.primary} disabled={pending}>
          {category ? t("save") : t("add")}
        </button>
        {onDone ? (
          <button type="button" className={ui.ghost} onClick={onDone}>
            {t("cancel")}
          </button>
        ) : null}
        <div aria-live="polite">
          <Result state={state} />
        </div>
      </div>
    </form>
  );
}

/** One row's actions: edit (inline form) and delete (with confirmation). */
export function CategoryRowActions({ siteId, category, parents, hasChildren, defaultName }) {
  const t = useTranslations("Categories");
  const [editing, setEditing] = useState(false);
  const [state, action, pending] = useActionState(deleteCategoryAction, null);
  if (editing) {
    return (
      <div className="border-line-soft col-span-full mt-1 border-t pt-4">
        <CategoryForm
          siteId={siteId}
          category={category}
          parents={parents}
          hasChildren={hasChildren}
          onDone={() => setEditing(false)}
        />
      </div>
    );
  }
  const posts = category.postCount ?? 0;
  // One visible action per row (outline), delete in the "⋯" menu, red and
  // confirmed (J.3, DESIGN.md tables).
  return (
    <div className="flex items-center gap-1 self-start">
      <div aria-live="polite" className="mr-2 text-right">
        <Result state={state} />
      </div>
      <button type="button" className={ui.small} onClick={() => setEditing(true)}>
        {t("edit")}
      </button>
      <ActionMenu label={t("menu", { name: category.name })}>
        {category.isDefault ? (
          <button type="button" role="menuitem" disabled className={`${ui.menuItem} grid gap-0.5`}>
            <span>{t("delete")}</span>
            <span className="text-muted text-xs">{t("defaultNoDelete")}</span>
          </button>
        ) : (
          <form
            action={action}
            onSubmit={(e) => {
              const text = [
                t("deleteConfirm", { name: category.name }),
                posts > 0
                  ? defaultName
                    ? t("deleteConfirmPosts", { count: posts, target: defaultName })
                    : t("deleteConfirmPostsDefault", { count: posts })
                  : null,
                hasChildren ? t("deleteConfirmChildren") : null,
              ]
                .filter(Boolean)
                .join("\n\n");
              if (!window.confirm(text)) e.preventDefault();
            }}
          >
            <input type="hidden" name="siteId" value={siteId} />
            <input type="hidden" name="wpTermId" value={category.wpTermId} />
            <button role="menuitem" className={ui.menuItemDanger} disabled={pending}>
              {t("delete")}
            </button>
          </form>
        )}
      </ActionMenu>
    </div>
  );
}

/** Ustawienia: "Tylko moje kategorie" (default off; autosave, D149). */
export function OnlyOwnCategoriesForm({ siteId, value }) {
  const t = useTranslations("Categories.onlyOwn");
  const { state, pending, formProps } = useAutosave(onlyOwnCategoriesAction);
  return (
    <form {...formProps} className="grid gap-3">
      <input type="hidden" name="siteId" value={siteId} />
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          name="onlyOwn"
          defaultChecked={value}
          className={`${ui.checkbox} mt-0.5`}
        />
        <span className="grid gap-1">
          <span className="font-medium">{t("label")}</span>
          <span className="text-muted text-xs">{t("hint")}</span>
        </span>
      </label>
      <SaveStatus state={state} pending={pending} error={(st) => <Result state={st} />} />
    </form>
  );
}
