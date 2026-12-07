// Runs once when the Next.js server starts (not per request). In
// production the config check fails start-up on a missing secret or
// operator detail (LEGAL_*), so "[do uzupełnienia]" can never reach the
// terms a customer accepts (F25). Skipped while `next build` runs.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.NODE_ENV !== "production") return;
  const { getConfig } = await import("./lib/config.js");
  getConfig();
}
