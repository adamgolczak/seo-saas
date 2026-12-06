# Milestone 5 review

Fresh-session review (Opus 5.5, 2026-12-06) of the M5 article pipeline:
the article state machine, the approval window, lint retry and D70 recovery,
Batch API timing, revisions (R10), auto-publish, the `[TK]` repair (D74,
D75), edits after publishing (D76), WordPress import (D23) and the indexing
check (D10). The focus was on four risks: AI output reaching a site without
passing `lintArticle`, a post published twice, the wrong version published,
and an article that never publishes.

**Fix status (2026-12-06, step 3 of "Road to manual testers"):** #1 to #10
and #12 to #14 fixed with tests (decisions D92 to D101 in `MILESTONES.md`,
migrations 0022 and 0023). #11: the app side is done (`fixes.js` also fixes
alt text, category and tag names and FAQ answer links); the
`lint-article.mjs` change waits for Adam's OK (D95). Note on #12: per-item
error handling is in; the admin incident after repeated failures comes with
the M7 failed-jobs view. Note on #14: an orphan batch (process stopped
between the create reply and the database write) is shown as `unknown` at
once but not collected.

Only problems are listed, ranked by severity. `npm test` passed at review
time (53 files, 510 tests) and nothing was changed. Line numbers refer to
commit `3c3d905`.

| # | Finding | Severity | Risk |
| --- | --- | --- | --- |
| 1 | Restoring an old version publishes AI text that failed the gates | critical | bypasses lint |
| 2 | A short API outage fails articles for good and loses the topic | high | never publishes |
| 3 | Articles get stuck mid-pipeline when a job dies on its last attempt | high | never publishes |
| 4 | An AI version waiting for the customer (R10) blocks publishing forever | medium-high | never publishes |
| 5 | An article that reaches review late gets no approval window | medium-high | approval window |
| 6 | The `[TK]` repair approves on a site that switched to manual approval | medium | publishes without approval |
| 7 | A WordPress edit can be overwritten by a push written before it | medium | wrong version / republish |
| 8 | Lost ack plus a quick second edit: our own push is imported as a "WordPress edit" | medium | wrong version |
| 9 | Withdrawing an approval can publish at once | medium-low | approval window |
| 10 | Late acks of failed or superseded commands still change the article | low-medium | wrong state |
| 11 | Some AI text is never read by `lintArticle` | low-medium | bypasses lint |
| 12 | One bad row stops a whole sweep for every customer | low-medium | never publishes |
| 13 | A post WordPress didn't publish leaves the article in `publishing` forever | low | never publishes |
| 14 | Batch submit crash window: billed twice, cost not tracked | low | cost |

## 1. Restoring an old version publishes AI text that failed the gates (critical)

Where: `src/lib/articles/editor.js:372` (`restoreVersion`),
`src/lib/articles/review.js:426` (the gate of a customer version),
`src/app/app/sites/[id]/articles/[articleId]/edit/page.js:55-80` and `:136-146`.

The editor's "Wersje" panel lists every version of the article. That
includes AI drafts whose gate is `blocked` (they failed `lintArticle` or got
red flags in the fact check, marked "zablokowana") and AI versions whose fact
check never finished (gate `pending`). "Otwórz" shows their full text, and
"Przywróć jako nową wersję" copies that text into a new `customer_edit`
version. `saveCustomerVersion` sets every customer version's gate to
`passed` unless a verse placeholder is broken. The restored AI text can
therefore be approved, or auto-approved when the window ends, and then
published. On a published article it goes to WordPress at once
(`queueUpdate`).

Example:

1. v1 (`ai_draft`) fails lint because it names a competitor or links to a
   URL that wasn't in the sources.
2. v2 (`ai_lint_retry`) passes, and the article goes to review.
3. The customer opens v1, restores it and approves it.

The text that failed lint is now live. The same works for a version with
fact-check red flags (`contradicts_source`, `no_source`) and for a failed
revision's version.

This breaks the CLAUDE.md rule ("Never let AI output reach a customer site
without passing lintArticle") and D22 ("AI output stays fully gated"). It
also shows failing text to the customer, which D70 says never happens.

Fix direction: `restoreVersion` refuses AI versions (`ai_*` origins) whose
gate isn't `passed`, and the history shows them without "Otwórz" or
"Przywróć" (or hides them). The server action accepts any version ID, so
the check has to be in `restoreVersion`, not only in the UI. Add a test:
restoring a blocked `ai_draft` is refused.

## 2. A short API outage fails articles for good and loses the topic (high)

Where: `src/jobs/handlers/articles.js:43-68` (`articleJob`, `onLast`),
`src/lib/articles/writer.js:731` (`failArticle`),
`src/lib/articles/research.js:323` (`failResearch`), `src/jobs/queues.js`
(retry limits).

After a job's last retry the article becomes `failed`, and nothing retries
it later: there's no sweep and no admin action. The calendar item stays
`handed_off`, so the slot stays empty and the topic doesn't go back to
reserve. The customer sees a failed article under "W przygotowaniu" with no
"Dziennik pracy" entry.

The retry windows are short:

- `article-write`: 2 retries, 120 s with backoff (about 6 minutes, plus the
  SDK's 2 quick retries)
- `article-fact-check`: about 3 minutes
- `article-research`: up to about 15 minutes

An Anthropic overload (529), or a network or DataForSEO incident of 10 to 30
minutes, fails every article that hits it during that time. A missing or
revoked `ANTHROPIC_API_KEY` (a permanent error) fails them at once.

Not moving topics during an outage is the right call (the code comment says
so: "an outage can't run through the whole calendar"). The problem is that
an outage-failed article ends without any automatic recovery, which goes
against the "automatic recovery, admin sees statistics" rule.

Fix direction: keep the calendar still, but make an outage failure
recoverable. Record why the article failed (outage or content). A
maintenance step re-queues outage-failed articles from their stored run
input after about 1 h, 6 h and 24 h while the publish date is still ahead;
after that the topic swaps out like D70 (or moves to a later date). Write a
"Dziennik pracy" entry so the customer isn't left guessing. Cost: one more
call per retried article, about $0.10 for a direct Sonnet write.

## 3. Articles get stuck mid-pipeline when a job dies on its last attempt (high)

Where: `src/jobs/stuck-runs.js:28-31` (only brief and plan runs),
`src/worker/index.js:130` (graceful stop waits 30 s).

The "fail on the last attempt" logic is in each handler's `catch`. If the
worker process dies during the last attempt (a deploy, out of memory, a VPS
restart), pg-boss expires the job and marks it failed without running the
handler. The article stays in `researching`, `writing` or `revising` with
no end. A direct Sonnet call takes minutes and the graceful stop waits only
30 s, so a deploy during writing kills the attempt. The image job's
fallback (`passWithoutImage`) is skipped the same way, which also leaves the
article in `writing`. Nothing sweeps articles: `sweepStuckRuns` only covers
`brief_runs` and `plan_runs`.

`revising` is the worst case. The revision request stays `running`, so:

- the article can't be approved (`approvalBlock` needs `in_review`);
- no new revision can be requested (`REVISABLE`);
- `publishBlock` never sees it.

It never publishes, and the customer can do nothing about it. The same goes
for a `tk_repair` request.

Fix direction: extend the stuck sweep to articles. An article in
`researching`, `writing` or `revising` with no run activity for N minutes
and no live job on its queue gets its pending run queued once more (the
input is stored, so this buys at most one more call). If it gets stuck
again, it ends the way the job's last retry would have (`failArticle`, or
`failRevision`, which gives the unit back and returns the article to
review). Runs waiting in a batch (`inBatch`) are skipped, since a batch can
take up to 24 h by design.

## 4. An AI version waiting for the customer (R10) blocks publishing forever (medium-high)

Where: `src/lib/articles/review.js:259-285` (`approveArticle`),
`src/lib/articles/status.js:39-44` (`approvalBlock`),
`src/lib/articles/publish.js:126`, `src/lib/articles/revision.js:627-640`.

When the customer edits while a revision runs, the AI version waits in
`pending_ai_version_id`. While that field is set, `publishBlock` returns
`revision` for both `in_review` and `approved`, and only "Zastosuj wersję
AI" or "Odrzuć" ever clears it. Two ways this goes wrong:

- **Approve stays available next to the banner,** because `approvalBlock`
  ignores the waiting version. The customer approves their own text, the
  article moves to "Zaplanowane" and then never publishes, with nothing on
  screen saying why.
- **On an auto-publish site,** a customer who edited during a revision and
  doesn't come back never gets the article published, even though the
  window (`resumeDue`) runs out.

Fix direction: approving means "this text", so approving should clear
`pending_ai_version_id` (logged as discarded), or refuse with a `pending`
code until the customer chooses. For auto-publish sites, the end of the
window could discard the waiting AI version (the customer's own text
stands, as R10 promises) and publish. Either way, publishing shouldn't wait
on a choice nobody is asked to make.

## 5. An article that reaches review late gets no approval window (medium-high)

Where: `src/lib/articles/writer.js:969` (`approvalDueAt: article.publishAt`),
`src/lib/articles/handoff.js:36-52` (no limit on how late an item may be),
`src/lib/articles/publish.js:77-89`.

`passToCustomer` sets the end of the approval window to `publish_at`, no
matter what time it is. If the article reaches review after that, the next
publish sweep (within a minute) auto-approves and publishes it, and the
customer never sees it before it goes live. Ways to get there:

- **Handoff takes items however late they are.** Items whose
  `write_start_at` passed (or even their publish date) while
  `ARTICLE_PIPELINE` was 0, the customer had no access, the site wasn't
  active or no brief was approved are all handed off together once that
  changes. Each one is written with a direct call (no Batch discount) and
  published within a minute of reaching review. The result is a burst of
  several posts on one day, none of them reviewed.
- **A D30 or D70 swap partner** takes over a write start that is already
  in the past.
- **Slow recovery** (fix calls, fact-check retries) close to the date.

The revision path already has the right rule: `resumeDue` gives at least
24 h after the text changes (`REVIEW_GRACE_MS`). The first draft doesn't
get it.

In the dev database right now, 2 scheduled topics are past their write
start, one on each test site (none past the publish date yet). Each day
with `ARTICLE_PIPELINE=0` adds more.

Fix direction: use `resumeDue` (or a minimum based on `windowDays`) in
`passToCustomer`, and decide what handoff does with items that are already
late. Moving them to the next free dates (planning's `reslot`) is better
than writing them for a date that has passed. This needs your decision (see
the end).

## 6. The `[TK]` repair approves on a site that switched to manual approval (medium)

Where: `src/lib/articles/tk-repair.js:134-195` (`approveRepaired`,
`finishTkRepair`, `tkFallback`), `src/lib/planning/calendar.js:811` and
`:845-851`, `src/lib/articles/publish.js:121`.

The repair starts only on auto-publish sites, checked live. When it ends,
`approveRepaired` sets the article to `approved` without checking again.

Suppose the customer switches the site to "always wait" while the repair
runs, or an approval preset (church) turns on. `saveApprovalSettings` marks
`revising` articles `requires_manual_approval`, but `finishTkRepair` and
`tkFallback` ignore that flag. `publishBlock` checks manual mode only for
`in_review`, not for `approved`. So the repaired AI text is published on a
manual site without the customer's approval. The window is only a few
minutes, but the rule for approval-preset sites has no exceptions
(CLAUDE.md).

Fix direction: in `approveRepaired`, if `article.requiresManualApproval` or
`manualApproval(site)` is true, move the article to `in_review` with no
window instead. A sturdier option: record who approved, and have the
publish step refuse system approvals on manual sites.

## 7. A WordPress edit can be overwritten by a push written before it (medium)

Where: `src/lib/articles/wp-import.js:222-232` (supersedes `pending`
commands only), `src/lib/plugin/outbox.js:64-71` and `:166-176` (the
expected state is read at lease time). Compare `outbox.js:96-100`: test
posts only use reports received before the command was created.

When an edit made in WordPress is imported, only `pending` commands are
superseded. A command that is `leased` stays. That covers a command handed
to the plugin but never run (its time budget ran out) and one whose ack
was lost.

When its lease expires, the command is handed out again, and `baselineFor`
gives it the new baseline (the hash of the imported edit). The plugin sees
"post as expected" and overwrites the person's edit with the older app
text. The same happens after `trash` or `deleted`: the import clears the
baseline, the re-leased command has no expected state, and the plugin
either takes the post out of the bin (`wp_untrash_post`) and publishes it,
or creates a new post.

This breaks D23 ("no silent overwrites") and D76 ("the app never
republishes by itself"). Test posts already have the right guard; articles
don't.

Fix direction: the import also supersedes `leased` commands (a late ack of
one is still recorded, see #10). Or an article command's expected state is
the baseline as of the moment the command was created, so the plugin
refuses a command written before an import.

## 8. Lost ack plus a quick second edit: our own push is imported as a "WordPress edit" (medium)

Where: `src/lib/plugin/outbox.js:145-165` (R12 supersede on re-pick),
`wordpress-plugin/seo-articles/includes/class-seoa-commands.php:64-95`
(`changed_in_wp`, `repeated`).

Scenario, on a published article:

1. The customer saves v3 (command C3). The plugin runs it, but the ack is
   lost (timeout or 5xx).
2. Within the 10-minute lease, the customer saves again: v4 (command C4).
3. When C3's lease expires, `leaseCommands` sees a newer command and marks
   C3 `superseded` instead of handing it back. The plugin never gets to
   answer it with `repeated()`.
4. C4 goes out expecting the hash from before C3. WordPress has C3's text,
   so the plugin refuses (`changed_in_wp`) and forces a change report.
5. The report's hash isn't the article's baseline, so `storeChangeReports`
   takes our own C3 text for a person's edit. A `wordpress_import` version
   becomes current and published, and the review screen says "Ten artykuł
   zmieniono w WordPressie".
6. v4 is set aside as "unsent" until the customer restores it by hand.

The wrong version is live and the customer is told something that isn't
true.

Fix direction: don't supersede a command that was leased (it may have
run). Hand it back so `repeated()` acks it, then the newer command runs on
the right baseline. Alternatively, the plugin includes the ID of the last
command it applied in the change report (it already stores `META_CMD_ID`
and `META_CMD_HASH`), so the app can recognise its own push and apply that
command's ack instead of importing.

## 9. Withdrawing an approval can publish at once (medium-low)

Where: `src/lib/articles/review.js:291-310` (`withdrawApproval`),
`src/lib/articles/revision.js:278-284` (`applyPendingVersion`),
`src/lib/articles/tk-repair.js:198-208` (`customerEdited`).

`withdrawApproval` sets `approval_due_at` back to `publish_at`. If that date
has already passed, the article is back in review with its window already
over. That happens when an approved article is waiting because the site was
disconnected, the customer had no access, or a failed push is waiting for
its retry. The next sweep auto-approves and publishes the text the customer
just withdrew, usually within a minute of the blocker clearing.

`applyPendingVersion` from `approved` does the same, and `customerEdited`
(TK repair) sets the window to `now` on purpose. Compare `resumeDue`, which
guarantees 24 h.

Fix direction: use `resumeDue` (24 h grace) in these three places, or at
least in `withdrawApproval`. Withdrawing on an auto site with a future date
still auto-publishes on that date, which matches the D69 note; that part is
fine.

## 10. Late acks of failed or superseded commands still change the article (low-medium)

Where: `src/lib/plugin/outbox.js:377` (only `acked` commands are ignored),
`outbox.js:474-478`, `src/lib/articles/publish.js:517-538`.

`ackCommand` applies an ack to any command that isn't already `acked`,
including `failed` ones (lease limit reached) and `superseded` ones.

- **A late success ack of an older update** moves `published_version_id`
  and the WordPress baseline (`wp_content_hash`) back to that older
  version. The next push is then refused as a "WordPress edit", which
  leads to the same false import as #8.
- **A late failure ack of an old first-publish command** runs
  `onPublishFailed` again. An article that is `publishing` with a newer
  command in flight goes back to `approved`, and a third command gets
  queued. There's no duplicate post (the plugin upserts by ref), but the
  state and the incidents are wrong. If the newer command's ack then
  arrives, `onPublishAcked` ignores it (the status is no longer
  `publishing`) until the next retry.

Fix direction: an ack only changes the article when it belongs to the
article's newest post command, or the command is still `leased`. Otherwise
store it for the record and stop there. Keep the updates to `wp_posts`,
media and terms.

## 11. Some AI text is never read by `lintArticle` (low-medium)

Where: `skills/content-writer/scripts/lint-article.mjs:96-110`,
`src/lib/jsonld.js:142-145`, `src/lib/articles/image.js:49-57`,
`src/lib/articles/writer.js:487-507`.

These writer fields reach the site, but no lint rule reads them:

- **`faq[].answer`** goes into the FAQPage JSON-LD (the Yoast or Rank Math
  graph). Lint only checks that each FAQ question is an H2. Banned
  phrases, competitor names and links in the answers aren't checked (em
  dashes are fixed by `fixMechanical`). If an answer in `faq` differs from
  the body, Google also sees structured data that isn't on the page.
- **`image.alt_text`** is written to the WordPress attachment.
- **New `category` and `tags` names** are created as WordPress terms, each
  with a public archive page.
- **`meta_title`** is checked for em dashes but not for banned phrases or
  competitors. The phrase check only scans the title, meta description,
  excerpt and body.

`lint-article.mjs` is yours and stays unchanged (D70), so this needs your
decision: extend the lint script (edit shown to you first), or accept the
gap.

## 12. One bad row stops a whole sweep for every customer (low-medium)

Where: `src/lib/ai/batch.js:147-180` (`pollBatches`),
`src/lib/articles/publish.js:355-368` (`publishDue`),
`src/jobs/handlers/maintenance.js:11-18` with
`src/lib/articles/handoff.js:190-198`.

These loops have no per-item `try/catch`, so if one item throws every time,
every run of the sweep stops at it:

- **`pollBatches`:** an error in `onResult` (for example a database
  constraint on an odd writer reply) aborts before the batch is marked
  ended and before any later batch is read. Nobody gets batch results.
- **`publishDue`:** candidates are ordered by `publish_at`, so the same
  oldest article comes first every minute. If `startPublish` throws for
  it, no article on any site publishes.
- **`maintenance`:** an error in `handOff` skips the remaining handoffs and
  the later steps (daily syncs, nudges).

The indexing sweep and `importPendingReports` already get this right: they
log the error and continue.

Fix direction: a `try/catch` per item with a log line, as in
`indexChecksDue`, and an admin incident after N failures of the same item.

## 13. A post WordPress didn't publish leaves the article in `publishing` forever (low)

Where: `src/lib/articles/publish.js:448`, plugin `post_result()`.

The ack reports the post's real status. Something on the site can turn our
`publish` into `pending`, `draft` or `future`: an editorial-workflow or
security plugin, or a `wp_insert_post_data` filter. Then `onPublishAcked`
returns without changing anything. The article stays `publishing` (not
editable, no withdraw), with no event, no incident and no retry. Only a
later edit report gets it out, for example when someone publishes the post
by hand.

Fix direction: treat an ack with any other status as a failure with its own
code (a `publish_failed` incident, and a customer log entry saying
WordPress didn't publish the post), or as `unpublished` so the existing
import path takes over.

## 14. Batch submit crash window: billed twice, cost not tracked (low)

Where: `src/lib/articles/writer.js:249-267`, `src/lib/ai/batch.js:40-73`.

The process can stop after `batches.create` succeeds but before the
`provider_batches` row is inserted or the run's `api_call_id` is saved. The
retry then submits the request again, because `inBatch` is false. The
first batch is never polled:

- it is still billed;
- its `api_calls` row stays `pending` until the 30 h sweep marks it
  unknown;
- its cost never reaches the per-customer dashboard.

There's no content risk: the run is accepted only once.

Fix direction: store the batch ID from the create response first, in one
step with the `api_calls` update. Before resubmitting, look for a pending
`api_calls` row with the same `batch_custom_id`.

## Notes (no change needed now)

- **Church sites can't publish before M6.** Every verse placeholder blocks
  publishing (`publishBlock` returns `verses`), by design. The "let one
  auto-publish" test step needs the non-church test site.
- **Indexing check:** an article whose check throws every time (a parser
  bug on one sitemap, not a network failure) is re-claimed every 30
  minutes forever, because `afterCheck` never runs. It's harmless, but a
  cap would end it.
- **Duplicate fact checks:** `checkFacts` doesn't claim its run the way the
  writer does. Two copies of the job both call Haiku (about $0.005 each);
  the second insert hits the unique index and the job retries harmlessly.

## Checked and found sound

- **Lint gate:** what is linted is what is stored (`fixMechanical`, then
  `lintArticle` on the same object, in `storeReply`). The fact check and
  the image step run only on a version whose latest lint and fact-check
  rows are OK (`gatesPassed`). `passToCustomer` requires `writing` and no
  current version.
- **Publish gate:** it is re-checked under the article row lock in
  `startPublish` (gate passed, no `[TK]`, no verses, no open revision).
  Manual sites are checked live for `in_review`.
- **Publishing twice:** the plugin upserts by ref under its pull lock, and
  `repeated()` handles a command sent again. `startPublish` can't queue a
  second first publish while the article is `publishing`. No path was found
  that creates a second WordPress post for one article, apart from
  re-creating a post deleted in WordPress (#7).
- **Which version goes out:** `approved` publishes `approved_version_id`,
  which every customer edit keeps in step with the current version.
  Auto-approval in `in_review` publishes the current version. Edits during
  `publishing` are refused.
- **Batch timing (D33):** Batch is used only while the full window plus
  12 h is left. Fix calls and resubmissions re-check the timing and fall
  back to direct calls. A result for a run that has already finished is
  ignored.
- **Revision quota:** taken and given back in the same transactions as the
  request. There's one active request per article (unique index), and R10
  compares against `current_version_id`.
- **Echo filter:** a change report is compared with the article's current
  baseline (the R26 fix).

## Decisions needed before fixing

Answered 2026-12-06: #2 → D92 (retry 1 h / 6 h / 24 h, then swap), #4 → D93
(approve discards the waiting AI version), #5 → D94 (late topics move to
the next free dates, 24 h minimum review), #11 → D95 (extend the lint, diff
shown first). See `MILESTONES.md`.

1. **#2:** how long should the app keep retrying an outage-failed article,
   and what happens after that: swap the topic out, or move it to a later
   date?
2. **#4:** when the customer approves while an AI version is waiting,
   should the app discard that version automatically, or refuse until they
   choose?
3. **#5:** what should handoff do with topics that are already late: move
   them to the next free dates (recommended), or write them anyway with a
   minimum review time?
4. **#11:** extend `lint-article.mjs` to FAQ answers, alt text, term names
   and the meta title, or accept the gap?

Suggested fix order: 1, 3, 2, 6, 4, 5, then 7 to 10 together (they share
the outbox ack and supersede rules), 12, 9, 11 after the decision, 13, 14.
