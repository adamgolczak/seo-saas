import { getTranslations } from "next-intl/server";

// Distinct <title> per /app page (WCAG 2.4.2); the /app layout adds the
// "· PodbijSEO" suffix. Use: export const generateMetadata = pageTitle("articles");
export function pageTitle(key, values) {
  return async function generateMetadata(props) {
    const t = await getTranslations("PageTitles");
    const vals = typeof values === "function" ? await values(props) : values;
    return { title: t(key, vals) };
  };
}
