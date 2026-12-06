// WordPress slugs from Polish text. Pure: the editor uses it in the browser,
// and the server applies it again on every save.
const PL_ASCII = { ą: "a", ć: "c", ę: "e", ł: "l", ń: "n", ó: "o", ś: "s", ź: "z", ż: "z" };
export const SLUG_MAX = 120;

/** Lowercase ASCII words joined by hyphens. */
export function slugify(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[ąćęłńóśźż]/g, (c) => PL_ASCII[c])
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX)
    .replace(/-+$/, "");
}
