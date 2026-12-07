// Better Auth (D13, D28): email + password, email verification, password
// reset, admin role. Emails go through the `email-send` job (Resend), never
// straight from the request.
import { createHash } from "node:crypto";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { admin } from "better-auth/plugins";
import { nextCookies } from "better-auth/next-js";
import { getDb } from "../db/index.js";
import { betterAuthSchema } from "../db/schema/auth.js";
import { QUEUES } from "../jobs/queues.js";
import { sendJob } from "../jobs/producer.js";
import { MIN_PASSWORD_LENGTH } from "./auth-constants.js";
import { getConfig } from "./config.js";
import { ensureCustomerForUser } from "./customers.js";
import { clientIp, recordLegalAcceptance } from "./legal.js";
import { logger } from "./logger.js";

const log = logger.child({ mod: "auth" });

/** Stable key for one token, so a retried job never sends twice. */
/** Error code the signup form shows as "Zaakceptuj regulamin…" (D116). */
export const LEGAL_NOT_ACCEPTED = "LEGAL_NOT_ACCEPTED";

/**
 * Sign-up needs the terms checkbox (D116): the form sends acceptLegal: true;
 * without it the request is refused before any account is made.
 */
export const requireLegalOnSignUp = createAuthMiddleware(async (ctx) => {
  if (ctx.path !== "/sign-up/email") return;
  if (ctx.body?.acceptLegal !== true) {
    throw new APIError("BAD_REQUEST", {
      code: LEGAL_NOT_ACCEPTED,
      message: "The terms and privacy policy must be accepted",
    });
  }
});

/** Store the sign-up acceptance; the "Akceptuję" screen catches a failure here. */
export async function recordSignUpAcceptance(user, ctx) {
  if (ctx?.body?.acceptLegal !== true) return;
  const h = ctx.headers ?? ctx.request?.headers;
  try {
    await recordLegalAcceptance({
      userId: user.id,
      source: "signup",
      ipAddress: clientIp(h),
      userAgent: h?.get?.("user-agent") ?? null,
    });
  } catch (err) {
    log.error("recording terms acceptance at sign-up failed", {
      userId: user.id,
      err: err.message,
    });
  }
}

const tokenKey = (token) => createHash("sha256").update(token).digest("hex").slice(0, 32);

function queueEmail(kind) {
  return async ({ user, url, token }) => {
    await sendJob(QUEUES.EMAIL_SEND, { kind, userId: user.id, url, tokenKey: tokenKey(token) });
  };
}

export function createAuth() {
  const config = getConfig();
  return betterAuth({
    appName: "SEO",
    baseURL: config.appUrl,
    secret: config.authSecret,
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      schema: betterAuthSchema,
      transaction: true,
    }),
    user: { modelName: "auth_users" },
    session: { modelName: "auth_sessions" },
    account: { modelName: "auth_accounts" },
    verification: { modelName: "auth_verifications" },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: queueEmail("reset_password"),
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: queueEmail("verify_email"),
    },
    hooks: { before: requireLegalOnSignUp },
    databaseHooks: {
      user: {
        create: {
          // Every login gets its customer right away (D26, D34). If this
          // fails, the app creates it on first visit (ensureCustomerForUser).
          after: async (user, ctx) => {
            await recordSignUpAcceptance(user, ctx);
            try {
              await ensureCustomerForUser(user);
            } catch (err) {
              log.error("customer creation after sign-up failed", {
                userId: user.id,
                err: err.message,
              });
            }
          },
        },
      },
    },
    plugins: [
      admin({ defaultRole: "user", adminRoles: ["admin"] }),
      nextCookies(), // must stay last
    ],
  });
}

/** The Better Auth instance (created on first use, so builds need no env). */
export function getAuth() {
  globalThis.__seoAuth ??= createAuth();
  return globalThis.__seoAuth;
}
