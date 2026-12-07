// Better Auth error → Polish message key under Auth.errors.
const KNOWN = new Set([
  "INVALID_EMAIL_OR_PASSWORD",
  "EMAIL_NOT_VERIFIED",
  "USER_ALREADY_EXISTS",
  "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL",
  "PASSWORD_TOO_SHORT",
  "PASSWORD_TOO_LONG",
  "INVALID_EMAIL",
  "INVALID_TOKEN",
  "TOKEN_EXPIRED",
  "BANNED_USER",
  "LEGAL_NOT_ACCEPTED",
  "INVITE_INVALID",
]);

export function authErrorKey(error) {
  if (!error) return null;
  if (error.status === 429) return "TOO_MANY_REQUESTS";
  return KNOWN.has(error.code) ? error.code : "generic";
}
