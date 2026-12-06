#!/usr/bin/env node
// Loads the UBG Bible text from data/bible/ into Postgres (M6, D102). The
// worker does the same at start; this is for a manual load or check.
import { closeDb, getDb } from "../src/db/index.js";
import { ensureBible } from "../src/lib/bible/load.js";

try {
  const { loaded, verses } = await ensureBible(getDb());
  console.log(loaded ? `[bible] loaded ${verses} verses` : "[bible] already loaded");
} catch (err) {
  console.error("[bible] failed:", err.message);
  process.exitCode = 1;
} finally {
  await closeDb();
}
