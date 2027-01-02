import { verifyTurnstileToken } from "@marsidev/react-turnstile/server";
import { firebaseDemo, localFirebaseEmulators, turnstileTestMode } from "./runtimeConfig";

export async function verifyTurnstile(request: Request) {
  const hostname = new URL(request.url).hostname;
  if (firebaseDemo) {
    return localFirebaseEmulators && ["localhost", "127.0.0.1"].includes(hostname)
      && (await request.clone().json().catch(() => null))?.turnstileToken === "demo-archery";
  }
  const secret = turnstileTestMode
    ? "1x0000000000000000000000000000000AA"
    : process.env.TURNSTILE_SECRET_KEY;
  if (!secret || (!turnstileTestMode && /^[123]x0{15,}/.test(secret))) return false;
  if (turnstileTestMode && !["localhost", "127.0.0.1", "[::1]"].includes(hostname)) return false;

  try {
    // Leave the original request, including its CSRF token, intact for Auth.js.
    const copy = request.clone();
    const token = request.headers.get("content-type")?.includes("application/json")
      ? (await copy.json()).turnstileToken
      : (await copy.formData()).get("turnstileToken");

    // Cloudflare's dummy response uses example.com and omits the action.
    const result = await verifyTurnstileToken({
      secretKey: secret,
      token,
      allowedHostnames: [turnstileTestMode ? "example.com" : hostname],
      expectedAction: turnstileTestMode ? undefined : "login",
      timeoutMs: 5000,
    });
    return result.ok;
  } catch {
    return false;
  }
}
