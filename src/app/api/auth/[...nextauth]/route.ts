import type { NextRequest } from "next/server";
import { handlers } from "@/lib/auth";
import { verifyTurnstile } from "@/lib/turnstile";

export const { GET } = handlers;

export async function POST(request: NextRequest) {
  const url = new URL(request.url);
  const [action] = url.pathname.slice("/api/auth".length).split("/").filter(Boolean);
  if (action === "signin" && !(await verifyTurnstile(request))) {
    // next-auth/react reads the error from the returned URL for redirect: false.
    return Response.json({ url: new URL("/login?error=Turnstile", url).href }, { status: 403 });
  }
  return handlers.POST(request);
}
