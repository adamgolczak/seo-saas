// Where to go after logging in: only same-site paths under /app or a team
// invitation (D108), never "//host", backslashes or other schemes (open
// redirect).
export function safeNext(value) {
  if (
    typeof value !== "string" ||
    !(value.startsWith("/app") || value.startsWith("/zaproszenie/")) ||
    value.startsWith("//")
  )
    return "/app";
  if (/[\\\s]/.test(value)) return "/app";
  return value;
}
