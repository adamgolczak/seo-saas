# WordPress, Yoast and Rank Math: verified API facts

Checked 2026-12-02 against source and official docs: WordPress trunk
(7.3-alpha), Yoast SEO 29.0-RC5, Rank Math 1.0.283. Re-check when a major
version changes. "Source only" = not in the vendor's docs, read from code.

## WordPress core

- `wp_insert_post( $postarr, $wp_error, $fire_after_hooks )`: terms, then
  `tax_input`, then `meta_input`, then `_thumbnail_id`; then `save_post`,
  `wp_insert_post`, then `wp_after_insert_post`. So `meta_input` is saved
  before the save hooks fire.
- `tax_input` is silently dropped without a user who has `assign_terms`
  (cron, nopriv ajax). Use `wp_set_object_terms()` (no capability check;
  hierarchical taxonomies need term IDs).
- Without a user, content is filtered by kses (`wp_kses_post` tags). Our
  HTML must stay within those tags. Always set `post_author` explicitly.
- `wp_update_post` on a draft/pending post with no GMT date resets the date
  to now unless `'edit_date' => true`. A `publish` post with a future GMT date
  becomes `future`.
- `media_handle_sideload( $file_array, $post_id, $desc, $post_data )`:
  outside admin, require `wp-admin/includes/media.php`, `file.php` and
  `image.php`. On error the temp file stays; unlink it. WebP uploads since
  5.8. If the image editor can't do WebP, the sideload still succeeds but
  with no sub-sizes (source only).
- `set_post_thumbnail()` deletes `_thumbnail_id` if
  `wp_get_attachment_image( $id, 'thumbnail' )` returns nothing.
- WP-Cron: `cron_schedules` filter for custom intervals. An outside trigger
  is a plain GET of `/wp-cron.php` **without** `doing_wp_cron`, and it works
  even with `DISABLE_WP_CRON`. Since 6.9, `wp_cron()` spawns on `shutdown`.
- admin-ajax: `wp_ajax_nopriv_{action}`. `action` must be in `$_REQUEST`, so
  pass `?action=` in the URL when the body is raw JSON. Custom headers are in
  `$_SERVER['HTTP_X_…']`; use hyphens in header names (nginx drops
  underscores). `wp_send_json( $data, $status )`.
- `wp_remote_post`: default timeout 5 s, `sslverify` true; a string body
  is sent raw. `stream` + `filename` writes the response to a file.
  `wp_remote_retrieve_header` is case-insensitive.
- Self-hosted updates (5.8+): plugin header `Update URI: https://<host>/…`
  plus filter `update_plugins_<host>( $update, $plugin_data, $plugin_file,
  $locales )`. Return false or an array with `version` (required), `slug`,
  `url`, `package`, `tested`, `requires_php`, `icons`. Core sorts it into
  `response` / `no_update`. The filter runs only during `wp_update_plugins()`
  (every 12 h). "View details" uses the `plugins_api` filter (`$action ===
  'plugin_information'`, matching `$args->slug`).
- Automatic plugin updates (read in WordPress 7.1.5 core, 2026-12-08,
  `WP_Automatic_Updater::should_update`): a plugin updates by itself when
  its update item has `autoupdate`, or when auto-updates for plugins are
  enabled (`wp_is_auto_update_enabled_for_type`) and its file is in the
  site option `auto_update_plugins`; filter `auto_update_plugin` has the
  last word. Core sets `$update->plugin = $plugin_file` on items from
  `update_plugins_<host>`, so self-hosted plugins qualify. Runs from
  `wp_maybe_auto_update` after the twice-daily version check.
  `wp_update_plugins()` re-checks after 1 minute on update-core.php, 1 hour
  on plugins.php / update.php, 12 hours otherwise.
- Translations bundled in the plugin still need `load_plugin_textdomain()`
  on `init` (6.7+). `.l10n.php` files are supported since 6.5 and win over
  `.mo`; `.mo` is still loaded when no `.l10n.php` exists. Don't call `__()`
  before `after_setup_theme`.
- `wp_add_dashboard_widget( $id, $name, $callback )` on `wp_dashboard_setup`.
- Edit detection: `wp_after_insert_post( $post_id, $post, $update,
  $post_before )` fires after meta and terms are saved, also for the block
  editor. Skip revisions and autosaves; require `get_current_user_id() > 0`
  and flag our own writes.

- Terms (checked 2026-12-08, developer.wordpress.org, D142):
  `wp_insert_term( $term, $taxonomy, $args )` takes `description`, `parent`,
  `slug`, `alias_of`; returns `['term_id', 'term_taxonomy_id']`. Same name
  under the same parent → `term_exists` (data: the existing ID); a taken slug
  with a different name is made unique silently (`slug-2`).
  `wp_update_term( $id, $taxonomy, $args )` also takes `name`; a taken slug
  passed explicitly (parent unchanged) → `duplicate_term_slug`. Both unslash
  name and description (source only), so pass `wp_slash()`ed values.
  `wp_delete_term()`: `true`, `false` (no such term), `0` (the default
  category), WP_Error (bad taxonomy). Posts left without a category get
  `default_category`; children move to the deleted term's parent; its term
  meta is removed. `get_terms()` accepts `meta_key` / `meta_value`
  (WP_Term_Query) for finding a term by its meta.

## Yoast SEO

- Meta keys (source only): `_yoast_wpseo_title`, `_yoast_wpseo_metadesc`,
  `_yoast_wpseo_focuskw`, `_yoast_wpseo_canonical`,
  `_yoast_wpseo_schema_page_type`, `_yoast_wpseo_schema_article_type`.
  Writing them with `meta_input` is picked up (indexables rebuild on
  `wp_insert_post`). Indexables are saved only on production environments.
- Detect: `defined( 'WPSEO_VERSION' )`.
- Schema: filter `wpseo_schema_graph( $graph, $context )`. `@id`s: WebPage =
  canonical URL (no hash), Article = canonical `#article`, Person =
  `site_url#/schema/person/<hash>`, also `#website` and `#organization`.
- Yoast's FAQ block makes the WebPage `@type` `['WebPage','FAQPage']`, sets
  `mainEntity` to `[{ '@id': canonical#q }]` and adds top-level `Question`
  nodes. We do the same in `wpseo_schema_graph`.
- Author details: merge into the Person node the Article's `author` points
  to (or use `wpseo_schema_person`).

## Rank Math

- Meta keys (source only): `rank_math_title`, `rank_math_description`,
  `rank_math_focus_keyword` (comma-separated, first is primary),
  `rank_math_canonical_url`.
- Detect: `class_exists( 'RankMath' )` / `defined( 'RANK_MATH_VERSION' )`,
  on `plugins_loaded` or later.
- Schema: `rank_math/json_ld( $data, $jsonld )` (documented). Keys:
  `publisher`, `WebSite`, `WebPage` (`#webpage`), `ProfilePage` (author
  Person), `BreadcrumbList`. At priority 99 Rank Math merges any `FAQPage`
  entry into `WebPage`. Safe pattern: at a priority between 11 and 98, append
  to `$data['faqs']['mainEntity']` (create `['@type' => 'FAQPage']` if
  missing).
