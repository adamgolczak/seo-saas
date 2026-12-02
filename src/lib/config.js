// Validated configuration. Every env var the app or worker reads goes
// through here; add new ones to the schema and to .env.example together.
import { z } from "zod";

const optional = z
  .string()
  .optional()
  .transform((v) => (v === "" ? undefined : v));

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    APP_URL: z.url(),
    DATABASE_URL: z
      .string()
      .regex(/^postgres(ql)?:\/\//, "must be a postgres:// connection string"),
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
    BETTER_AUTH_SECRET: z.string().min(32, "must be at least 32 characters"),
    RESEND_API_KEY: optional,
    EMAIL_FROM: optional,
    POLAR_ACCESS_TOKEN: optional,
    POLAR_WEBHOOK_SECRET: optional,
    POLAR_SERVER: z.enum(["sandbox", "production"]).default("sandbox"),
    POLAR_PRODUCT_ID: optional,
  })
  .superRefine((e, ctx) => {
    if (e.NODE_ENV !== "production") return;
    for (const key of [
      "RESEND_API_KEY",
      "EMAIL_FROM",
      "POLAR_ACCESS_TOKEN",
      "POLAR_WEBHOOK_SECRET",
      "POLAR_PRODUCT_ID",
    ]) {
      if (!e[key]) ctx.addIssue({ code: "custom", path: [key], message: "required in production" });
    }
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
    authSecret: e.BETTER_AUTH_SECRET,
    resendApiKey: e.RESEND_API_KEY,
    emailFrom: e.EMAIL_FROM,
    polar: Object.freeze({
      accessToken: e.POLAR_ACCESS_TOKEN,
      webhookSecret: e.POLAR_WEBHOOK_SECRET,
      server: e.POLAR_SERVER,
      productId: e.POLAR_PRODUCT_ID,
    }),
  });
}

let cached;

/** Parsed config, validated on first use (not at import, so builds don't need secrets). */
export function getConfig() {
  cached ??= parseConfig(process.env);
  return cached;
}
