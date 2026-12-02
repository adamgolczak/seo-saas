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
   the site's own host.
3. The plugin checks `state`, then `POST /api/plugin/v1/connect` with
   `{ code, verifier, install_id, env }`. The app checks the verifier and
   that `env.home_url` matches the approved URL, revokes any old key, stores
   a new 32-byte secret (AES-256-GCM, `SITE_SECRET_KEYS`) and answers
   `{ site_id, secret, key_version }`. The same install may retry before
   expiry and gets the same secret (lost answer). A successful connect
   archives any other live site row with the same URL (proof of control).
   A `sync_request` is queued.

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
- Wake-up job `wp-wakeup` (pg-boss, one queued per site): signed `a2p` ping
  to `admin-ajax.php?action=seoa_ping` (plugin schedules an immediate pull),
  then a plain `GET wp-cron.php`. Only the site's own host is called, and
  private addresses are refused in production (checked inside the socket
  lookup). Sent when a command is queued, and by maintenance for sites
  silent for 30 minutes.
- Maintenance: connected sites silent for 6 hours → `stale` + open
  `site_offline` incident (alerts in M7); resolved on the next check-in.
  Daily `sync_request`. Nonces pruned after 15 minutes.

## Commands (`outbox_commands`)

- `upsert_post { ref, post, terms, featured_image, seo, schema }`. `ref` is
  the article ID (M5) or `test:<site id>`; the plugin stores it in
  `_seoa_ref` and finds the post by it, so a lost ack never creates a second
  post. Terms are set with `wp_set_object_terms`; new ones are created and
  returned. The image is downloaded with a signed `POST media`, checked
  against `sha256`, sideloaded once (`_seoa_media_id`). SEO fields go to the
  active SEO plugin's meta. Structured data is stored in `_seoa_schema`.
- `unpublish_post { ref }` → draft.
- `sync_request` → users (can edit posts, no e-mails), categories and tags,
  posts and pages, sent with `POST sync` in pages; the last page lists all
  IDs so the app marks removed rows.
- Acks are idempotent. Retryable errors go back to `pending`; after 5
  leases a post command fails with a `publish_failed` incident.
- Keep mode (no access, D5): only `sync_request` is handed out.

## WordPress edits (D23)

The plugin reports a person's saves of our posts (`wp_after_insert_post`,
real user, hash of title/content/excerpt/slug/status changed) with the next
pull. Each post command is leased with the expected hash (article baseline;
for test posts the last ack or a report received before the command was
created). If the post's current hash differs, the plugin refuses with
`changed_in_wp` (no incident) and reports the current state. Reports
matching our own ack are recorded as `own_push`. Importing article edits as
versions is M5.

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
