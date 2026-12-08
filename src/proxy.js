// 1. Optional Basic Auth for the whole app (SITE_BASIC_AUTH, src/lib/basic-auth.js).
// 2. Optimistic redirect: no session cookie on a protected path → login page.
//    Real checks happen in src/lib/session.js, close to the data.
import { NextResponse } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import { basicAuthOk, isBasicAuthExempt } from "./lib/basic-auth.js";

export function proxy(request) {
  const { pathname, search } = request.nextUrl;

  if (
    !isBasicAuthExempt(pathname) &&
    !basicAuthOk(request.headers.get("authorization"), process.env.SITE_BASIC_AUTH)
  ) {
    return new NextResponse("Authentication required", {
      status: 401,
      headers: { "WWW-Authenticate": 'Basic realm="seo-tool", charset="UTF-8"' },
    });
  }

  if (!pathname.startsWith("/app") && !pathname.startsWith("/admin")) {
    return NextResponse.next();
  }

  if (!getSessionCookie(request)) {
    const login = new URL("/login", request.url);
    // Come back after logging in (e.g. the plugin's connect page).
    if (pathname !== "/app") login.searchParams.set("next", pathname + search);
    return NextResponse.redirect(login);
  }
  // The page asked for, so the one-time terms screen (D116) can come back
  // to it. Only a hint for redirects; never trusted for access.
  const headers = new Headers(request.headers);
  headers.set("x-seo-path", pathname + search);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  // Every path; the Basic Auth exemptions are decided in code above.
  matcher: ["/:path*"],
};
