// Links into the customer's own WordPress admin (connection notice, F42).
// The plugin's settings page slug is `seo-articles`
// (wordpress-plugin/seo-articles/includes/class-seoa-admin.php).

/** The site's own WordPress admin screen for a state, or null. */
export function wpAdminHref(siteUrl, status) {
  if (!siteUrl) return null;
  let base;
  try {
    base = new URL(siteUrl);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(base.protocol)) return null;
  const path =
    status === "stale"
      ? "wp-admin/plugins.php"
      : status === "disconnected"
        ? "wp-admin/options-general.php?page=seo-articles"
        : null;
  if (!path) return null;
  const root = base.pathname.endsWith("/") ? base.pathname : `${base.pathname}/`;
  return `${base.origin}${root}${path}`;
}
