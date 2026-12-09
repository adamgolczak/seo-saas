// D173: pages an article supports. The keyword planner puts phrases at
// positions 11–20 (Search Console) in a job's `supports` ([{query, page}]);
// the writer links each page once with the phrase as link text
// (skills/content-writer/SKILL.md). The pages go first in the internal link
// targets, so lintArticle allows and counts them, and an app check next to
// lintArticle (which stays unchanged) makes sure each is linked once.

const key = (url) => String(url ?? "").replace(/\/+$/, "");

/** The job's supported pages first in the link targets (at most `max`, never fewer than them). */
export function withSupportLinks(targets, job, max) {
  const seen = new Set();
  const first = [];
  for (const s of job?.supports ?? []) {
    if (!s?.page || seen.has(key(s.page))) continue;
    seen.add(key(s.page));
    const known = (targets ?? []).find((t) => key(t.url) === key(s.page));
    first.push(known ?? { url: s.page, title: s.query, topic: s.query });
  }
  if (!first.length) return targets ?? [];
  const rest = (targets ?? []).filter((t) => !seen.has(key(t.url)));
  return [...first, ...rest].slice(0, Math.max(max, first.length));
}

/** Failures, read like lint failures, for supported pages not linked exactly once. */
export function supportLinkFailures(article, job) {
  const failures = [];
  const body = String(article?.body_markdown ?? "");
  const urls = [...body.matchAll(/\[[^\]]+\]\(([^)\s]+)\)/g)].map((m) => key(m[1]));
  const done = new Set();
  for (const s of job?.supports ?? []) {
    if (!s?.page || done.has(key(s.page))) continue;
    done.add(key(s.page));
    const n = urls.filter((u) => u === key(s.page)).length;
    if (n === 0) {
      failures.push(`supported page missing (link it once, link text "${s.query}"): ${s.page}`);
    } else if (n > 1) {
      failures.push(`supported page linked ${n} times (once only): ${s.page}`);
    }
  }
  return failures;
}
