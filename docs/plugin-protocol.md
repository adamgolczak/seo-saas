# Plugin ↔ app protocol (M2, D15)

The WordPress plugin (`wordpress-plugin/seo-articles/`) is a thin client.
The app never pushes data to WordPress: it queues commands and nudges the
site; the plugin pulls, runs and acks them. Works where the REST API is
blocked (only `admin-ajax.php`, `wp-cron.php` and outgoing HTTPS are used).

## Connect (one-time code + PKCE)

1. WordPress admin clicks "Połącz". The plugin stores `state` and a PKCE
   `verifier` (transient, 15 min) and sends the browser to
   `APP_URL/app/connect?site_url&return_url&state&challenge`
   (`challenge = base64url(sha256(verifier))`).
2. The logged-in customer (with access) confirms. The app finds or creates
   the site (plan site limit), stores `sha256(code)` with the challenge
   (10 min) and redirects to `return_url?code&state`. `return_url` must be on
   the site's own host. If another customer's non-archived site holds the
   URL, the page says so ("Ta strona jest połączona z innym kontem…"),
   issues no code and offers `return_url?state&error=url_taken`. IP-address
   site URLs are refused in production.
3. The plugin checks `state`, then `POST /api/plugin/v1/connect` with
   `{ code, verifier, install_id, env }`. The app checks the verifier and
   that `env.home_url` matches the approved URL, revokes any old key, stores
   a new 32-byte secret (AES-256-GCM, `SITE_SECRET_KEYS`) and answers
   `{ site_id, secret, key_version }`. The same install may retry before
   expiry and gets the same secret (lost answer). A connect is no proof of
   owning the WordPress (code and `env.home_url` pass through whoever
   confirms), so if a non-archived site of **another customer** holds the
   URL (any connection status), the exchange fails with `url_taken` (409)
   and that site stays untouched (D43); Adam frees the URL with "Archiwizuj"
   in `/admin` after checking who owns it. The same customer's duplicate
   rows are archived. Exchanges for one URL are serialised (advisory lock).
   A `sync_request` is queued; an open `site_offline` incident is resolved.
   The plugin stores its `home_url` with the secret.

## Signing (both ways)

Headers: `X-Seoa-Site`, `X-Seoa-Key` (key version), `X-Seoa-Time` (unix
seconds), `X-Seoa-Nonce` (16–64 chars `[A-Za-z0-9_-]`), `X-Seoa-Signature`
(hex HMAC-SHA256 with the secret).

String to sign, lines joined with `\n`:
`seoa-v1`, direction, route, site id, key version, time, nonce,
`sha256_hex(raw body)`.

| Direction | Who → who | Route | Replay protection |
| --- | --- | --- | --- |
| `p2a` | plugin request | `pull`, `ack`, `sync`, `media`, `disconnect` | app: `request_nonces` (PK site+nonce), ±300 s |
| `a2p-res` | app answer | same route; **request's nonce** | bound to the request nonce |
| `a2p` | app wake-up | `ping` | plugin: nonces in an option, ±300 s |

The app checks: headers → credential (site + key version) → signature →
revoked? → time window → nonce. Answers after a valid signature are signed,
including `key_revoked` (signed with the revoked key, so the plugin can
safely forget its secret) and `stale_timestamp` (carries `server_time`; the
plugin stores a clock offset and retries once). The plugin ignores any
unsigned answer. Implementations: `src/lib/plugin/signing.js`,
`src/lib/plugin/verify.js`, `includes/class-seoa-signer.php`,
`includes/class-seoa-client.php`; `tests/plugin-signing.test.js` checks both
produce the same signature.

## Polling and wake-up

- WP-Cron `seoa_pull` every 5 minutes. `POST pull { env, changes }` →
  `{ commands (≤5, leased 10 min), next_poll_seconds, server_time, keep_mode }`.
  The plugin runs each command and `POST ack { command_id, ok, result | error }`.
  It keeps pulling while full batches come back (40 s budget per run).
- Staging copies and migrated clones carry the live site's secret. A pull
  whose `env.home_url` doesn't normalise to the site's `home_url_key` gets a
  signed `site_moved` (409): no check-in, no lease, `wp_endpoints`
  untouched, audit `site.url_mismatch` at most hourly. The plugin doesn't
  pull at all when `home_url` differs from the one stored at connect, nor
  after a signed `site_moved` for its current address ("Sprawdź teraz" asks
  again); it keeps the secret and shows a notice ("Adres tej strony różni
  się od połączonego…"). `POST disconnect { home_url }` from another address
  is refused the same way, so a staging copy's "Rozłącz" only forgets its
  own copy. Connections from 0.1.0 store `home_url` after the first accepted
  pull. Known gap: a site that really moves domain gets a new site row when
  reconnected (decide before launch).
- Wake-up job `wp-wakeup` (pg-boss, one queued per site): signed `a2p` ping
  to `admin-ajax.php?action=seoa_ping` (plugin schedules an immediate pull),
  then a plain `GET wp-cron.php`. Only `…/admin-ajax.php` and
  `…/wp-cron.php` on the site's own host are called, and private addresses
  are refused in production (`net.BlockList`, which also catches
  IPv4-mapped IPv6 like `[::ffff:7f00:1]`, plus NAT64 and 6to4; checked
  inside the socket lookup). Sent when a command is queued, and by
  maintenance for sites silent for 30 minutes.
- Maintenance: connected sites silent for 6 hours → `stale` + open
  `site_offline` incident (alerts in M7); resolved on the next check-in,
  on reconnect, disconnect and archive.
  Daily `sync_request`. Nonces pruned after 15 minutes.

## Commands (`outbox_commands`)

- `upsert_post { ref, post, terms, featured_image, seo, schema }`. `ref` is
  the article ID (M5) or `test:<site id>`; the plugin stores it in
  `_seoa_ref` and finds the post by it, so a lost ack never creates a second
  post. Terms are set with `wp_set_object_terms`; new ones are created and
  returned. The image is downloaded with a signed `POST media`, checked
  against `sha256`, sideloaded once (`_seoa_media_id`). A reused attachment
  gets the app's `alt` only when `update_alt` is true (since 0.1.3: the app
  sends it when the alt text changed in the app since the last accepted
  push, so an alt edited in the media library stays). `featured_image: null`
  removes the post's image; no `featured_image` key leaves it alone (an
  image the customer set in WordPress, D23). SEO fields go to the active SEO
  plugin's meta. Structured data is stored in `_seoa_schema`.
- `unpublish_post { ref }` → draft.
- `upsert_author` (D47) → `{ ref, display_name, email?, bio }` creates a user
  with the Author role (always; no other role is possible), random password,
  no e-mail sent; an empty e-mail becomes `<login>-<hash>@autor.invalid`.
  `{ ref, wp_user_id, bio }` only updates an existing user's Biographical Info
  (users who can `edit_posts`; never role, e-mail, password or name). The
  user gets `_seoa_author_ref` meta, so a repeated command answers with the
  same user. Ack result: `{ wp_user_id, display_name, roles, bio,
  profile_url }`. The app removes `email` from the stored command after the
  ack or failure. Errors: `bad_ref`, `bad_name`, `bad_email`, `email_exists`,
  `no_user`, `not_an_author`, or WordPress's own `wp_insert_user` codes.
- `upsert_category` (D142, plugin 0.1.4+) → `{ ref, wp_term_id?, name,
  slug, description, parent }`. Without `wp_term_id` it creates the
  category and stores `_seoa_ref` term meta, so a repeated command answers
  with the same term. `parent` 0 = top level; only one level of nesting (the
  parent must be top level, a category with children can't get a parent).
  Name and description are slashed for `wp_insert_term` / `wp_update_term`.
  Errors: `bad_ref`, `bad_name`, `not_found`, `bad_parent`, `has_children`,
  or WordPress's own (`term_exists`, `duplicate_term_slug`, `missing_parent`).
- `delete_category` (D142) → `{ ref, wp_term_id }`. WordPress moves posts
  left without a category to the default one and lifts subcategories to the
  deleted one's parent. The default category is refused
  (`default_category`); a missing term counts as deleted.
- Both answer `{ term?, deleted?, categories }`: every category (id, name,
  slug, parent, count, description, default), so the app replaces its copy
  and marks missing ones removed. A refused category command makes the app
  queue a `sync_request` (its copy is out of date). With a plugin older
  than 0.1.4 the app shows "zaktualizuj wtyczkę" instead of the forms.
- `sync_request` → users (can edit posts, no e-mails), categories and tags,
  posts and pages (with `author` = `post_author` since 0.1.2; categories
  with `description` and `default` since 0.1.4), sent with `POST sync` in
  pages; the last page lists all IDs so the app marks removed rows. A
  check-in from a new plugin version queues one (`plugin_updated`).
- Acks are idempotent. Retryable errors go back to `pending`; after 5
  leases a post command fails with a `publish_failed` incident.
- Lost acks: after a successful write the plugin stores `_seoa_cmd_id`,
  `_seoa_cmd_hash` and `_seoa_cmd_result` on the post. When the same command
  comes back (lease expired) and the post's hash still equals
  `_seoa_cmd_hash`, it acks the stored result again instead of refusing its
  own push as `changed_in_wp`.
- Keep mode (no access, D5): only `sync_request` is handed out.

## WordPress edits (D23)

The plugin reports a person's saves of our posts (`wp_after_insert_post`,
real user, hash of title/content/excerpt/slug/status changed) with the next
pull. Each post command is leased with the expected hash (article baseline;
for test posts the last ack or a report received before the command was
created). If the post's current hash differs, the plugin refuses with
`changed_in_wp` (no incident) and reports the current state. A report
matching the state we last pushed is recorded as `own_push` (articles: the
article's baseline; test posts: the latest ack; an older ack doesn't count,
since a post restored from the bin or an edit undone can match it).

Article reports are imported at once (`src/lib/articles/wp-import.js`; the
publish sweep and the editor retry a failed import): the WordPress state
becomes the newest version (`wordpress_import`), current and, while live,
published; it is the new baseline; pending pushes written before it are
superseded (an app edit not yet sent stays in the history). Bodies stay
Markdown when they render back to the same post, else HTML (D29,
`src/lib/articles/wp-html.js`). Status: draft, private, bin or deleted →
`unpublished`, published again → `published`; only a status change makes no
new version. A featured image that isn't one of ours is kept as
`wp_featured_media_id`.

## Structured data (D4)

The app sends `{ faq, author, standalone }` (`src/lib/jsonld.js`). Yoast: FAQ
becomes Question nodes and WebPage `@type [WebPage, FAQPage]`, author
details merge into the Article's author Person. Rank Math: FAQ goes into
`$data['faqs']` (Rank Math merges it into WebPage), author details into
its author Person. Neither: the standalone graph plus our title and meta
description. Tokens like `{{permalink}}` are filled at render time. Data
stays after cancellation.

## Updates (D3)

`npm run plugin:build` bakes `APP_URL` into the zip (`SEOA_APP_URL` and the
`Update URI` header), stores it under `STORAGE_DIR/plugin/` and marks it
current in `plugin_releases`. WordPress asks `GET /api/plugin/v1/update`
through `update_plugins_<host>`; the zip is served by
`/api/plugin/download/<file>` (`latest` for the customer download link).

- The plugin caches the update answer for 1 hour and clears it when
  Kokpit → Aktualizacje opens (`load-update-core.php`, where "Sprawdź
  ponownie" lives), so a new release shows there at once (0.1.5+).
- Automatic updates (0.1.5+): on its first load the plugin adds itself to
  WordPress's `auto_update_plugins` site option (the list the "Włącz
  automatyczne aktualizacje" link writes) and sets `seoa_auto_update_set`,
  so a customer who turns it off keeps it off. WordPress then installs new
  releases on its twice-daily update run.
- The app says "Jest nowa wersja wtyczki" (`PluginUpdateNotice`, rules in
  `pluginUpdateState`, `src/lib/plugin/releases.js`) on Przegląd and
  Połączenia → WordPress: at once (amber) when a feature in
  `PLUGIN_FEATURES` needs it, at once (blue) when the site's plugin is
  older than 0.1.5 and can't update itself, otherwise only once the release
  is 2 days old (auto-update had its chance). The connection page lists
  the three ways to update, opens the site's own Wtyczki screen (WordPress
  address, not a headless front) and links the zip.
