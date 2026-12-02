// Better Auth (D13, D28): email + password, email verification, password
// reset, admin role. Emails go through the `email-send` job (Resend), never
// straight from the request.
import { createHash } from "node:crypto";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { admin } from "better-auth/plugins";
import { nextCookies } from "better-auth/next-js";
import { getDb } from "../db/index.js";
import { betterAuthSchema } from "../db/schema/auth.js";
import { QUEUES } from "../jobs/queues.js";
import { sendJob } from "../jobs/producer.js";
import { MIN_PASSWORD_LENGTH } from "./auth-constants.js";
import { getConfig } from "./config.js";
import { ensureCustomerForUser } from "./customers.js";
import { logger } from "./logger.js";

const log = logger.child({ mod: "auth" });

/** Stable key for one token, so a retried job never sends twice. */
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
    databaseHooks: {
      user: {
        create: {
          // Every login gets its customer right away (D26, D34). If this
          // fails, the app creates it on first visit (ensureCustomerForUser).
          after: async (user) => {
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
