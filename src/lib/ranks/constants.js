// Progress reporting constants shared by the jobs and the pages (D165).
// Kept apart from tracking.js so pages don't load the DataForSEO client.
export const MAX_PHRASES = 30;
export const MAX_MONEY_PHRASES = 10;
// Weekly checks read Google's first 30 organic results (3 SERP pages).
export const CHECK_DEPTH = 30;
// Rows kept from the "ranked keywords" snapshot (D168: 100 is plenty for
// the 20-row table; the totals come from `metrics` whatever the limit).
export const SNAPSHOT_ROWS = 100;
