// Validated configuration. Every env var the app or worker reads goes
// through here; add new ones to the schema and to .env.example together.
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.url(),
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, "must be a postgres:// connection string"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export function parseConfig(env) {
  const result = schema.safeParse(env);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join("\n")}`);
  }
  const e = result.data;
  return Object.freeze({
    env: e.NODE_ENV,
    isProd: e.NODE_ENV === "production",
    appUrl: e.APP_URL.replace(/\/$/, ""),
    databaseUrl: e.DATABASE_URL,
    logLevel: e.LOG_LEVEL,
  });
}

let cached;

/** Parsed config, validated on first use (not at import, so builds don't need secrets). */
export function getConfig() {
  cached ??= parseConfig(process.env);
  return cached;
}
