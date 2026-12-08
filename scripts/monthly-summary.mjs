#!/usr/bin/env node
// Sends the monthly summaries (D146) now, as if it were 10:00 Warsaw time on
// the 1st of the following month, to try them without waiting. The worker
// sends the e-mails (or prints them to its log without RESEND_API_KEY).
// Each site and month goes out once: summing up the current month here
// means the real summary on the 1st is skipped for it.
// Usage: npm run email:monthly [-- 2026-11]   (default: the current month)
import { sendMonthlySummaries } from "../src/lib/notify/monthly.js";
import { localDate, zonedTime } from "../src/lib/planning/schedule.js";

const tz = "Europe/Warsaw";
const arg = process.argv[2] ?? localDate(new Date(), tz).slice(0, 7);
if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(arg)) {
  console.error("Usage: npm run email:monthly [-- YYYY-MM]");
  process.exit(2);
}
const [y, m] = arg.split("-").map(Number);
const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
try {
  const count = await sendMonthlySummaries({ now: zonedTime(next, "10:00", tz) });
  console.log(`[email:monthly] ${arg}: ${count} e-mail(s) queued`);
  process.exit(0);
} catch (err) {
  console.error(`[email:monthly] ${err.message}`);
  process.exit(1);
}
