// Validated configuration. Every env var the app or worker reads goes
// through here; add new ones to the schema and to .env.example together.
import { z } from "zod";
import { parseKeyring } from "./plugin/secrets.js";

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
    ANTHROPIC_API_KEY: optional,
    RESEND_API_KEY: optional,
    EMAIL_FROM: optional,
    SUPPORT_EMAIL: optional.pipe(z.email().optional()),
    POLAR_ACCESS_TOKEN: optional,
    POLAR_WEBHOOK_SECRET: optional,
    POLAR_SERVER: z.enum(["sandbox", "production"]).default("sandbox"),
    POLAR_PRODUCT_ID: optional,
    SITE_SECRET_KEYS: optional,
    STORAGE_DIR: z.string().default("./storage"),
    ALLOW_PRIVATE_SITE_URLS: z.enum(["0", "1"]).optional(),
    DATAFORSEO_LOGIN: optional,
    DATAFORSEO_PASSWORD: optional,
    DATAFORSEO_BASE_URL: z.url().default("https://api.dataforseo.com"),
    DATAFORSEO_AI_VOLUME: z.enum(["0", "1"]).default("0"),
    ARTICLE_PIPELINE: z.enum(["0", "1"]).default("0"),
    PIXABAY_API_KEY: optional,
    // "Połącz z Google" (D170): OAuth client of the Google Cloud project.
    GOOGLE_CLIENT_ID: optional,
    GOOGLE_CLIENT_SECRET: optional,
    // Who runs the service (terms and privacy policy, D116). Filled at deploy.
    LEGAL_COMPANY_NAME: optional,
    LEGAL_ADDRESS: optional,
    LEGAL_NIP: optional,
    LEGAL_EMAIL: optional.pipe(z.email().optional()),
    LEGAL_HOSTING: optional,
    // Admin cost view: costs in zł next to USD. Empty = USD only.
    USD_PLN_RATE: optional.pipe(z.coerce.number().positive().optional()),
  })
  .superRefine((e, ctx) => {
    if (e.NODE_ENV !== "production") return;
    for (const key of [
      "ANTHROPIC_API_KEY",
      "RESEND_API_KEY",
      "EMAIL_FROM",
      "POLAR_ACCESS_TOKEN",
      "POLAR_WEBHOOK_SECRET",
      "POLAR_PRODUCT_ID",
      "SITE_SECRET_KEYS",
      "DATAFORSEO_LOGIN",
      "DATAFORSEO_PASSWORD",
      "PIXABAY_API_KEY",
      "LEGAL_COMPANY_NAME",
      "LEGAL_ADDRESS",
      "LEGAL_NIP",
      "LEGAL_EMAIL",
      "LEGAL_HOSTING",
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
  let siteSecretKeyring;
  try {
    siteSecretKeyring = parseKeyring(e.SITE_SECRET_KEYS);
  } catch (err) {
    throw new Error(`Invalid environment configuration:\n  SITE_SECRET_KEYS: ${err.message}`);
  }
  return Object.freeze({
    env: e.NODE_ENV,
    isProd: e.NODE_ENV === "production",
    appUrl: e.APP_URL.replace(/\/$/, ""),
    databaseUrl: e.DATABASE_URL,
    logLevel: e.LOG_LEVEL,
    authSecret: e.BETTER_AUTH_SECRET,
    anthropicApiKey: e.ANTHROPIC_API_KEY,
    resendApiKey: e.RESEND_API_KEY,
    emailFrom: e.EMAIL_FROM,
    // "Pomoc i kontakt" in the avatar menu opens a mail to this address.
    supportEmail: e.SUPPORT_EMAIL,
    polar: Object.freeze({
      accessToken: e.POLAR_ACCESS_TOKEN,
      webhookSecret: e.POLAR_WEBHOOK_SECRET,
      server: e.POLAR_SERVER,
      productId: e.POLAR_PRODUCT_ID,
    }),
    siteSecretKeyring,
    storageDir: e.STORAGE_DIR,
    dataforseo: Object.freeze({
      login: e.DATAFORSEO_LOGIN,
      password: e.DATAFORSEO_PASSWORD,
      baseUrl: e.DATAFORSEO_BASE_URL.replace(/\/$/, ""),
      // AI search volume costs about as much as the keyword ideas call
      // itself; off in development (decision D49).
      aiVolume: e.DATAFORSEO_AI_VOLUME === "1",
    }),
    // Article pipeline (M5): off until the new prompts are reviewed. When off,
    // no calendar item is handed off to writing, so nothing is bought.
    articlePipeline: e.ARTICLE_PIPELINE === "1",
    // Featured images (free API). Without it articles go to review without
    // an image (the customer can add one) and /admin counts them.
    pixabayApiKey: e.PIXABAY_API_KEY,
    // Search Console (D170). Without them "Połącz z Google" says it isn't
    // available yet; the redirect URI is APP_URL + /api/google/callback.
    google: Object.freeze({
      clientId: e.GOOGLE_CLIENT_ID,
      clientSecret: e.GOOGLE_CLIENT_SECRET,
    }),
    // Shown in the terms and privacy policy (D116); empty ones show a
    // placeholder and a warning in /admin.
    legal: Object.freeze({
      companyName: e.LEGAL_COMPANY_NAME,
      address: e.LEGAL_ADDRESS,
      nip: e.LEGAL_NIP,
      email: e.LEGAL_EMAIL ?? e.SUPPORT_EMAIL,
      hosting: e.LEGAL_HOSTING,
    }),
    usdPlnRate: e.USD_PLN_RATE,
    // Wake-up calls go to customer-supplied URLs: block private networks
    // in production (SSRF), allow them locally for the Docker WordPress.
    allowPrivateSiteUrls: e.ALLOW_PRIVATE_SITE_URLS
      ? e.ALLOW_PRIVATE_SITE_URLS === "1"
      : e.NODE_ENV !== "production",
  });
}

let cached;

/** Parsed config, validated on first use (not at import, so builds don't need secrets). */
export function getConfig() {
  cached ??= parseConfig(process.env);
  return cached;
}
