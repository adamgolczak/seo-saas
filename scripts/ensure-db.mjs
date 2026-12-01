#!/usr/bin/env node
// Local dev helper, run before `npm run dev` and `npm run worker`.
// 1. If Docker isn't answering and Colima is installed, start Colima.
// 2. Start the Postgres service from docker-compose.yml (no-op if running).
// 3. Wait until Postgres reports healthy.
// Skipped when SKIP_ENSURE_DB=1 (e.g. on the VPS or in CI).

import { execSync, spawnSync } from "node:child_process";

if (process.env.SKIP_ENSURE_DB === "1") process.exit(0);

const quiet = { stdio: "ignore" };
const has = (cmd) => spawnSync("sh", ["-c", `command -v ${cmd}`], quiet).status === 0;
const dockerUp = () => spawnSync("docker", ["info"], quiet).status === 0;

if (!has("docker")) {
  console.error(
    "[ensure-db] docker CLI not found. Install it: brew install colima docker docker-compose",
  );
  process.exit(1);
}

if (!dockerUp()) {
  if (!has("colima")) {
    console.error("[ensure-db] Docker is not running and Colima is not installed.");
    process.exit(1);
  }
  console.log("[ensure-db] Docker not running, starting Colima...");
  execSync("colima start", { stdio: "inherit" });
}

execSync("docker compose up -d --wait postgres", { stdio: "inherit" });
console.log("[ensure-db] Postgres is ready.");
