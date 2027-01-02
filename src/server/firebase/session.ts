import { createHash } from "node:crypto";
import { ActionCodeOperation, parseActionCodeURL } from "firebase/auth";
import type { DecodedIdToken } from "firebase-admin/auth";
import { FieldValue } from "firebase-admin/firestore";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { loginHref, safeCallbackPath } from "@/lib/authPages";
import { sendLinkWithResend } from "@/lib/email/sendSignInEmail";
import { firebaseConfig, firebaseCookieName, firebaseDemo } from "@/lib/runtimeConfig";
import { verifyTurnstile } from "@/lib/turnstile";
import { adminAuth, db } from "./admin";
import { ensureProfile, isProfileUid, readProfile } from "./profiles";

const sessionLifetimeSeconds = 14 * 24 * 60 * 60;
const recentSignInSeconds = 5 * 60;
const emailLimitWindowMs = 15 * 60 * 1000;
const emailProofLifetimeMs = 24 * 60 * 60 * 1000;
const noStore = {
  "Cache-Control": "no-store",
  ...(firebaseDemo && { "X-Archery-Emulator": "demo-archery" }),
};
const invalidCredentials = new Set([
  "auth/argument-error",
  "auth/invalid-id-token",
  "auth/id-token-expired",
  "auth/id-token-revoked",
  "auth/session-cookie-expired",
  "auth/session-cookie-revoked",
  "auth/user-disabled",
  "auth/user-not-found",
]);

function isInvalidCredential(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error &&
    typeof error.code === "string" && invalidCredentials.has(error.code);
}

async function verifyCookie(cookie: string | undefined) {
  if (!cookie) return null;

  let identity: DecodedIdToken;
  try {
    identity = await adminAuth.verifySessionCookie(cookie, true);
  } catch (error) {
    if (isInvalidCredential(error)) return null;
    throw error;
  }
  return isProfileUid(identity.uid) ? identity : null;
}

// A retry may still need to remove the Auth identity after its profile was anonymized.
export async function deletionUserId() {
  return (await verifyCookie((await cookies()).get(firebaseCookieName)?.value))?.uid;
}

async function readSession(cookie: string | undefined) {
  const identity = await verifyCookie(cookie);
  if (!identity) return null;
  const user = await readProfile(identity.uid);
  return user ? { user, expires: new Date(identity.exp * 1000).toISOString() } : null;
}

export async function auth() {
  return readSession((await cookies()).get(firebaseCookieName)?.value);
}

function jsonError(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: noStore });
}

function sessionCookieResponse(request: NextRequest, value: string, maxAge: number) {
  const response = NextResponse.json({ ok: true }, { headers: noStore });
  response.cookies.set(firebaseCookieName, value, {
    httpOnly: true,
    secure: request.nextUrl.protocol === "https:",
    sameSite: "lax",
    path: "/",
    maxAge,
  });
  return response;
}

function normalizedEmail(value: unknown) {
  if (typeof value !== "string") return null;
  const email = value.normalize("NFKC").trim().toLowerCase();
  return email.length <= 254 && /^[^\s@,;"<>]+@[^\s@,;"<>]+$/.test(email) ? email : null;
}

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function emailAttemptsRef(email: string) {
  return db.collection("signInEmailAttempts").doc(sha256(email));
}

type EmailProof = { hash: string; createdAt: number };

async function allowEmailSend(email: string) {
  const attemptsRef = emailAttemptsRef(email);
  const now = Date.now();

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(attemptsRef);
    const attempts: number[] = snapshot.get("times") ?? [];
    const recent = attempts.filter((time: number) => time > now - emailLimitWindowMs);
    if (recent.length >= 3) return false;

    const proofs: EmailProof[] = snapshot.get("proofs") ?? [];
    transaction.set(attemptsRef, {
      times: [...recent, now],
      proofs: proofs.filter(proof => proof.createdAt > now - emailProofLifetimeMs),
    });
    return true;
  });
}

async function startEmailSignIn(request: NextRequest, body: Record<string, unknown>, origin: string) {
  const email = normalizedEmail(body.email);
  if (!email) return jsonError("AccessDenied", 400);
  if (!(await verifyTurnstile(request))) return jsonError("Turnstile", 403);
  if (!(await allowEmailSend(email))) return jsonError("AccessDenied", 429);

  const callback = safeCallbackPath(typeof body.redirectTo === "string" ? body.redirectTo : undefined, origin);
  const loginUrl = new URL(loginHref(callback), origin);
  // The Auth emulator records generated links in its local out-of-band codes inbox.
  const generated = await adminAuth.generateSignInWithEmailLink(email, { url: loginUrl.href, handleCodeInApp: true });
  const link = parseActionCodeURL(generated);
  if (link?.operation !== ActionCodeOperation.EMAIL_SIGNIN) return jsonError("Configuration", 503);

  // Only accept codes issued after this app's Turnstile and rate-limit checks.
  await emailAttemptsRef(email).update({
    proofs: FieldValue.arrayUnion({ hash: sha256(link.code), createdAt: Date.now() }),
  });
  if (!firebaseDemo) {
    loginUrl.searchParams.set("mode", "signIn");
    loginUrl.searchParams.set("oobCode", link.code);
    loginUrl.searchParams.set("apiKey", link.apiKey);
    await sendLinkWithResend(email, loginUrl.href);
  }
  return NextResponse.json({ ok: true }, { headers: noStore });
}

function isRecentVerifiedIdentity(identity: DecodedIdToken) {
  const age = Math.floor(Date.now() / 1000) - identity.auth_time;
  return isProfileUid(identity.uid) && normalizedEmail(identity.email) !== null &&
    identity.email_verified === true && Number.isFinite(age) && age >= 0 && age <= recentSignInSeconds;
}

async function redeemEmailLink({ email: inputEmail, oobCode }: Record<string, unknown>) {
  const email = normalizedEmail(inputEmail);
  if (!email || typeof oobCode !== "string" || !oobCode || oobCode.length > 1024) {
    return jsonError("Verification", 400);
  }

  const hash = sha256(oobCode);
  const proofs: EmailProof[] = (await emailAttemptsRef(email).get()).get("proofs") ?? [];
  const earliest = Date.now() - emailProofLifetimeMs;
  if (!proofs.some(proof => proof.hash === hash && proof.createdAt > earliest)) {
    return jsonError("Verification", 401);
  }

  const base = firebaseDemo
    ? "http://127.0.0.1:9099/identitytoolkit.googleapis.com"
    : "https://identitytoolkit.googleapis.com";
  const endpoint = new URL(`${base}/v1/accounts:signInWithEmailLink`);
  if (!firebaseConfig.apiKey) return jsonError("Configuration", 503);
  endpoint.searchParams.set("key", firebaseConfig.apiKey);
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, oobCode }),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (response.status >= 500) return jsonError("Configuration", 503);
  if (!response.ok) return jsonError("Verification", 401);

  const { idToken, localId } = await response.json();
  if (typeof idToken !== "string" || !idToken) return jsonError("Verification", 401);
  const identity = await adminAuth.verifyIdToken(idToken, true);
  if (!isRecentVerifiedIdentity(identity) || identity.uid !== localId ||
      normalizedEmail(identity.email) !== email || identity.firebase?.sign_in_provider !== "password") {
    return jsonError("Verification", 401);
  }

  const customToken = await adminAuth.createCustomToken(identity.uid, { archeryEmailLink: true });
  return NextResponse.json({ customToken }, { headers: noStore });
}

async function createSession(request: NextRequest, body: Record<string, unknown>) {
  const { idToken } = body;
  if (typeof idToken !== "string" || !idToken) return jsonError("AccessDenied", 400);

  const identity = await adminAuth.verifyIdToken(idToken, true);
  if (!isRecentVerifiedIdentity(identity)) return jsonError("AccessDenied", 401);

  const provider = identity.firebase?.sign_in_provider;
  if (provider === "google.com") {
    if (!(await verifyTurnstile(request))) return jsonError("Turnstile", 403);
  } else if (provider !== "custom" || identity.archeryEmailLink !== true) {
    return jsonError("AccessDenied", 401);
  }

  if (!(await ensureProfile(identity))) return jsonError("AccessDenied", 401);
  const cookie = await adminAuth.createSessionCookie(idToken, { expiresIn: sessionLifetimeSeconds * 1000 });
  return sessionCookieResponse(request, cookie, sessionLifetimeSeconds);
}

export const handlers = {
  async GET(request: NextRequest) {
    if (request.nextUrl.pathname !== "/api/auth/session") return jsonError("AccessDenied", 404);
    try {
      return NextResponse.json(await readSession(request.cookies.get(firebaseCookieName)?.value), { headers: noStore });
    } catch {
      return jsonError("Configuration", 503);
    }
  },

  async POST(request: NextRequest) {
    const requestOrigin = request.nextUrl.origin;
    const origin = firebaseDemo
      ? ["http://localhost:3100", "http://127.0.0.1:3100"].find(value => value === requestOrigin)
      : process.env.FIREBASE_APP_ORIGIN;
    if (!origin || requestOrigin !== origin || request.headers.get("origin") !== origin) {
      return jsonError("AccessDenied", 403);
    }
    const mediaType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
    if (mediaType !== "application/json") return jsonError("AccessDenied", 415);
    const body = await request.clone().json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) return jsonError("AccessDenied", 400);

    try {
      switch (request.nextUrl.pathname) {
        case "/api/auth/session":
          return await createSession(request, body);
        case "/api/auth/email-link":
          return await redeemEmailLink(body);
        case "/api/auth/signin/resend":
          return await startEmailSignIn(request, body, origin);
        case "/api/auth/signout":
          return sessionCookieResponse(request, "", 0);
        default:
          return jsonError("AccessDenied", 404);
      }
    } catch (error) {
      if (isInvalidCredential(error)) return jsonError("AccessDenied", 401);
      return jsonError("Configuration", 503);
    }
  },
};
