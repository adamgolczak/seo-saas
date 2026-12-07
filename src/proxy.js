// Optimistic redirect: no session cookie on a protected path → login page.
// Real checks happen in src/lib/session.js, close to the data.
import { NextResponse } from "next/server";
import { getSessionCookie } from "better-auth/cookies";

export function proxy(request) {
  if (!getSessionCookie(request)) {
    const login = new URL("/login", request.url);
    // Come back after logging in (e.g. the plugin's connect page).
    const { pathname, search } = request.nextUrl;
    if (pathname !== "/app") login.searchParams.set("next", pathname + search);
    return NextResponse.redirect(login);
  }
  // The page asked for, so the one-time terms screen (D116) can come back
  // to it. Only a hint for redirects; never trusted for access.
  const headers = new Headers(request.headers);
  headers.set("x-seo-path", request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/app/:path*", "/admin/:path*"],
};
