import type { NextRequest } from "next/server";
import { session } from "@/server/backend";
import { firebaseEnabled } from "@/lib/runtimeConfig";
import { verifyTurnstile } from "@/lib/turnstile";

export async function GET(request: NextRequest) {
  return (await session()).handlers.GET(request);
}

export async function POST(request: NextRequest) {
  const url = new URL(request.url);
  const [action] = url.pathname.slice("/api/auth".length).split("/").filter(Boolean);
  if (!firebaseEnabled && action === "signin" && !(await verifyTurnstile(request))) {
    // next-auth/react reads the error from the returned URL for redirect: false.
    return Response.json({ url: new URL("/login?error=Turnstile", url).href }, { status: 403 });
  }
  return (await session()).handlers.POST(request);
}
