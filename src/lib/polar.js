// Polar.sh client (merchant of record, D-stack). API version 2026-10 of
// @polar-sh/sdk; field names are Polar's own (snake_case).
import { createPolar } from "@polar-sh/sdk/2026-10";
import { getConfig } from "./config.js";

export function polarConfigured() {
  const { polar } = getConfig();
  return Boolean(polar.accessToken && polar.productId);
}

export function getPolar() {
  const { polar } = getConfig();
  if (!polar.accessToken) throw new Error("POLAR_ACCESS_TOKEN is not set");
  globalThis.__seoPolar ??= createPolar({
    accessToken: polar.accessToken,
    environment: polar.server,
    timeout: 20,
  });
  return globalThis.__seoPolar;
}
