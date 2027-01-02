import { type NextRequest, type NextFetchEvent, type NextMiddleware, NextResponse } from "next/server";
import { isPublicAuthPath, loginHref } from "@/lib/authPages";
import { firebaseEnabled, firebaseCookieName } from "@/lib/runtimeConfig";

export async function proxy(request: NextRequest, event: NextFetchEvent) {
  if (!firebaseEnabled) {
    const proxy = (await import("@/lib/auth")).auth as NextMiddleware;
    return proxy(request, event);
  }
  // Pages and routes verify the cookie with Admin before reading any data.
  const { pathname, search } = request.nextUrl;
  if (isPublicAuthPath(pathname) || request.cookies.has(firebaseCookieName)) return NextResponse.next();
  return NextResponse.redirect(new URL(loginHref(pathname + search), request.url));
}

export const config = {
  // Installation assets must be fetchable without sign-in cookies.
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|icons/|icon\\.svg$|manifest\\.webmanifest$|offline/?$|sw\\.js$).*)",
  ],
};
