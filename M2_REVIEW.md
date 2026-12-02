# Milestone 2 review

Fresh-session review (Opus 5.5, 2026-12-02) of the M2 design and code: connect
flow, HMAC signing, nonce replay protection, polling, sites that stop checking
in. Problems only, ranked by severity. `npm test` passed (125 tests) at review
time; nothing was changed.

**All five fixes must be done before milestone 3 starts.** Tracked as the
"Review fixes" checklist under milestone 2 in `MILESTONES.md`. Decision D43
covers finding 1.

**Status (2026-12-02):** all five fixes built and tested (`npm test`, 163
tests; WP-CLI scenarios for #2 and #4 against the running app). Waiting for
Adam's re-test in `MILESTONES.md` ("M2 re-test after the review fixes").
Line numbers below refer to the code before the fixes. The "Smaller notes"
are unchanged.

## 1. Any paying customer can take over another customer's site (high)

Where: `src/lib/plugin/connect.js:116` ("Proof of control wins"),
`src/lib/sites.js:92` (`findCustomerSiteByUrl`).

The connect "proof of control" isn't proof. The one-time code passes through
the browser of whoever confirms, and `env.home_url` in the exchange is
whatever the caller sends. Customer B (any account with access) can:

1. open `/app/connect?site_url=https://ofiara.pl&return_url=https://ofiara.pl/x&state=…&challenge=<B's own>`
   in B's own account and confirm (creates B's row for ofiara.pl);
2. copy the code from the redirect URL (ofiara.pl never has to answer);
3. `POST /api/plugin/v1/connect` with that code, B's verifier and
   `env.home_url = https://ofiara.pl`.

Result: customer A's row for ofiara.pl is archived and its key revoked. A's
plugin gets a signed `key_revoked` and forgets its secret. When A reconnects,
`findCustomerSiteByUrl` skips archived rows, so A gets a new empty row: brief,
keyword bank, calendar and articles stay on the archived one. B can repeat it
at will and never touches the WordPress. The test "proof of control wins"
in `tests/db/plugin-connect.test.js` does exactly this, with no WordPress.

Fix (D43):

- In `exchangeConnectCode`, before anything is written: if a non-archived row
  of **another customer** has the same `home_url_key` (any connection status),
  throw `ConnectError("url_taken", 409)`. Don't archive it. Rows of the same
  customer keep today's behaviour.
- Same check on the confirm step (`/app/connect` page and
  `confirmConnectAction`): show a Polish message ("Ta strona jest połączona z
  innym kontem. Skontaktuj się z nami.", via `messages/pl.json`) and issue no
  code. The exchange check is the one that counts; this one is for the UI.
- Plugin: show a clear message for `seoa_err=url_taken` on the settings page
  (translated, `.po` → `.mo` + `.l10n.php`).
- `/admin`: an "Archive site" action (admin only, audit log, revokes the key)
  so Adam can free a URL after checking who really owns it.
- Replace the "proof of control wins" test: another customer's live row makes
  the exchange fail with `url_taken` and stays untouched. Add tests: a
  `stale` and a `disconnected` row of another customer also block; a row of
  the same customer doesn't.
- Update `SCHEMA.md` (`sites`, the "Adding a site claims nothing…" bullet) and
  `docs/plugin-protocol.md` (Connect step 3) to match.

## 2. Staging copies and migrated clones steal commands (high for the product)

Where: `src/app/api/plugin/v1/pull/route.js:13`, `src/lib/plugin/checkin.js`
(`applyCheckin`), plugin `class-seoa-runner.php` (`pull`).

Hosts' "1-click staging", migration plugins (Duplicator, All-in-One WP
Migration) and local copies copy the `seoa_connection` option, secret
included. Both copies then pull with valid signatures. The app never compares
the pulling site's `env.home_url` with `sites.home_url_key`, so:

- whichever copy pulls first gets the commands: an article can be published
  on staging, acked, and never reach the live site;
- `wp_endpoints` keeps switching between the copies, and `hostAllowed` then
  skips wake-ups while staging's URLs are stored;
- staging's syncs overwrite the live site's users, terms and posts;
- staging's check-ins keep the site from ever going `stale`.

Fix:

- App, `pull`: if `homeUrlKey(env.home_url) !== site.homeUrlKey`, answer a
  signed `{ error: "site_moved" }` (409). Record no check-in, lease nothing,
  don't touch `wp_endpoints`. Log it (audit `site.url_mismatch`, at most once
  per hour per site).
- Plugin: store `home_url` in `seoa_connection` at connect. If `home_url('/')`
  differs, don't pull and show an admin notice ("Adres tej strony różni się
  od połączonego. Jeśli strona się przeniosła, połącz ją ponownie."). Keep
  the secret: the live copy is fine. Same for a signed `site_moved` answer.
- Tests: pull with a different `home_url` gets `site_moved`, no lease, no
  endpoint change; matching URL (http vs https, `www.`) still works.
- Known gap, decide later (not a blocker): when a site really moves to a new
  domain, reconnecting from the new URL creates a new row (1-site limit on
  Starter). Needs a "same site, new address" path, at the latest before
  launch.

## 3. Private-address check bypassed with IPv4-mapped IPv6 (medium)

Where: `src/lib/plugin/wakeup.js:25` (`isPrivateAddress`).

`new URL("http://[::ffff:169.254.169.254]/")` gives hostname
`[::ffff:a9fe:a9fe]` (hex form). `isPrivateAddress` only unwraps the dotted
`::ffff:1.2.3.4` form, so it returns false. Checked: `parseConnectRequest`,
`pluginEnvSchema` and `hostAllowed` all accept such a URL. A customer can
register `http://[::ffff:127.0.0.1]:<port>` or the cloud metadata address and
have the worker POST and GET any path there every 30 minutes, in production
too. It's blind (only the status is logged), but the guard doesn't do what
`docs/plugin-protocol.md` says.

Fix:

- Replace the hand-written ranges with a `net.BlockList` (IPv4: 0/8, 10/8,
  100.64/10, 127/8, 169.254/16, 172.16/12, 192.0.0/24, 192.168/16, 198.18/15,
  224/3; IPv6: ::/128, ::1/128, fc00::/7, fe80::/10, ff00::/8,
  64:ff9b::/96, 2002::/16). Checked on Node 26: `BlockList.check()` matches
  `::ffff:7f00:1` against an IPv4 `127.0.0.0/8` rule.
- Refuse site URLs whose host is an IP address when
  `allowPrivateSiteUrls` is off (connect request, exchange, `createSite`).
- Only call ping URLs whose path ends in `/admin-ajax.php` and cron URLs
  ending in `/wp-cron.php`.
- Tests: hex and dotted mapped forms, NAT64, IP-literal site URL refused in
  production mode.

## 4. A lost ack turns our own push into a "WordPress edit" (medium)

Where: plugin `class-seoa-commands.php:61` (`changed_in_wp`),
`class-seoa-runner.php:132` (ack sent once, never resent).

If an ack doesn't reach the app (deploy restart, timeout, 500), nothing
resends it. The lease expires and the command comes back with the old
expected hash. The post now has our pushed content, so `changed_in_wp`
refuses, reports it as an edit, and the app can't mark it `own_push` (that
needs an ack's hash). Result: command `failed` although the post was updated;
in M5 the app would import its own article as "edited in WordPress".

Fix:

- On a successful write (`post_result`), store `_seoa_cmd_id` and
  `_seoa_cmd_hash` on the post. When the same command ID arrives again and the
  post's current hash equals `_seoa_cmd_hash`, return the stored result
  (re-ack) instead of refusing.
- Optional: keep failed acks in an option and resend them at the start of the
  next pull, before asking for new commands.
- Test: PHP-side behaviour is covered in the end-to-end run (block the ack
  once, check the second run acks `ok`, no `changed_in_wp`, no change
  report).

## 5. Reconnecting a stale site leaves its `site_offline` incident open (low)

Where: `src/lib/plugin/connect.js:169-171`, `src/lib/plugin/checkin.js:65`,
`src/lib/sites.js:108` (`disconnectSite`).

The exchange sets `connection_status = 'connected'` before `applyCheckin`,
which resolves the incident only when the status it reads is `stale`.
Disconnecting or archiving a site doesn't resolve it either. Because of
`incidents_one_open`, the next real outage creates no new incident (matters
for M7 alerts), and a healthy site shows as offline.

Fix: resolve open `site_offline` incidents in the exchange, in
`disconnectSite` and when a site is archived. Test: stale site → reconnect →
no open `site_offline`.

## Checked and fine

- HMAC string to sign identical in JS and PHP (tested); covers direction,
  route, site, key version, time, nonce and body hash; constant-time compare
  on both sides.
- App check order: headers → credential → signature → revoked → time → nonce.
  Nonces per site, pruned after 15 minutes (a replay can be valid for at most
  10).
- Every answer is signed and bound to the request's nonce; the plugin ignores
  unsigned answers and only acts on signed `key_revoked` / `stale_timestamp`.
- PKCE, `state` and the same-host return URL; codes stored hashed, single
  use, retry only for the same install.
- Ping: data-free, signed, nonce list; a replay only causes an extra pull.
- Plugin lock serialises pulls; leases with a maximum count; acks scoped to
  the site's own commands.
- Site secrets AES-256-GCM with a key ring.

## Smaller notes (not blockers)

- `src/lib/plugin/verify.js:36` reads the whole body before the size check
  when there's no `Content-Length` (chunked). Set `client_max_body_size` in
  nginx on the VPS (M7 deploy), or read with a cap.
- Stale sites are nudged every 30 minutes forever (two HTTP calls each). Back
  off after a few days.
- `sitesToNudge` uses `LIMIT 500` without `ORDER BY`: fine now, some sites
  starve at scale (order by `last_wakeup_at NULLS FIRST`).
- The plugin's ping nonce list is read-modify-write without a lock: two
  identical pings racing both pass. Harmless (only schedules a pull).
- Plugin updates aren't signed: whoever controls the app server can push code
  to every customer site. Built into D3; keep the VPS locked down.
