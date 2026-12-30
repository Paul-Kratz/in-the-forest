export { auth as proxy } from "@/lib/auth";

export const config = {
  // Installation assets must be fetchable without sign-in cookies.
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|icons/|icon\\.svg$|manifest\\.webmanifest$|offline/?$|sw\\.js$).*)",
  ],
};
