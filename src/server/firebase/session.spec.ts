/** @jest-environment node */

import { createHash } from "node:crypto";
import type { DecodedIdToken } from "firebase-admin/auth";
import { FieldValue } from "firebase-admin/firestore";
import { NextRequest } from "next/server";
import { sendLinkWithResend } from "@/lib/email/sendSignInEmail";
import { verifyTurnstile } from "@/lib/turnstile";
import { adminAuth } from "./admin";
import { ensureProfile } from "./profiles";
import { handlers } from "./session";

jest.mock("@/lib/runtimeConfig", () => ({
  firebaseConfig: { apiKey: "firebase-key" },
  firebaseCookieName: "firebase-session",
  firebaseDemo: false,
}));
jest.mock("@/lib/email/sendSignInEmail", () => ({ sendLinkWithResend: jest.fn() }));
jest.mock("@/lib/turnstile", () => ({ verifyTurnstile: jest.fn() }));
jest.mock("./profiles", () => ({
  ...jest.requireActual("./profiles"),
  ensureProfile: jest.fn(),
}));
jest.mock("./admin", () => ({
  adminAuth: {
    createCustomToken: jest.fn(),
    createSessionCookie: jest.fn(),
    generateSignInWithEmailLink: jest.fn(),
    verifyIdToken: jest.fn(),
  },
  db: {
    collection: () => ({ doc: (key: string) => mockDocument(key) }),
    runTransaction: (run: (transaction: typeof mockTransaction) => unknown) => run(mockTransaction),
  },
}));

const origin = "https://score.example";
const email = "archer@example.test";
const oobCode = "fixture-code";
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const mockSnapshot = { get: jest.fn() };
const mockRef = { get: jest.fn(), update: jest.fn() };
const mockDocument = jest.fn();
const mockTransaction = { get: jest.fn(), set: jest.fn() };
const fetchMock = jest.fn();
const originalFetch = global.fetch;
const originalEnv = process.env;
const authMock = jest.mocked(adminAuth);

function post(path: string, body: Record<string, unknown>, host = origin) {
  return handlers.POST(new NextRequest(`${host}/api/auth/${path}`, {
    method: "POST",
    headers: { origin: host, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

function identity(provider: string, extra?: Record<string, unknown>) {
  return {
    uid: "ArcherABC",
    email,
    email_verified: true,
    auth_time: Math.floor(Date.now() / 1000),
    firebase: { sign_in_provider: provider },
    ...extra,
  } as DecodedIdToken;
}

beforeEach(() => {
  jest.resetAllMocks();
  process.env = { ...originalEnv, FIREBASE_APP_ORIGIN: origin };
  global.fetch = fetchMock;
  mockDocument.mockReturnValue(mockRef);
  mockRef.get.mockResolvedValue(mockSnapshot);
  mockTransaction.get.mockResolvedValue(mockSnapshot);
});

afterEach(() => {
  jest.restoreAllMocks();
  process.env = originalEnv;
  global.fetch = originalFetch;
});

it("rejects a matching request URL and Origin for an unconfigured host", async () => {
  const response = await post("email-link", { email, oobCode }, "https://wrong.example");
  expect(response.status).toBe(403);
  expect(mockDocument).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("binds a Turnstile-verified request to the email and sends the app login URL", async () => {
  const now = Date.now();
  jest.spyOn(Date, "now").mockReturnValue(now);
  jest.mocked(verifyTurnstile).mockResolvedValue(true);
  authMock.generateSignInWithEmailLink.mockResolvedValue(
    `https://firebase.example/__/auth/action?mode=signIn&oobCode=${oobCode}&apiKey=firebase-key`,
  );

  const response = await post("signin/resend", { email: ` ${email.toUpperCase()} `, redirectTo: "/history" });
  expect(response.status).toBe(200);
  expect(mockDocument).toHaveBeenCalledWith(sha256(email));
  expect(mockRef.update).toHaveBeenCalledWith({
    proofs: FieldValue.arrayUnion({ hash: sha256(oobCode), createdAt: now }),
  });
  expect(sendLinkWithResend).toHaveBeenCalledWith(email,
    `${origin}/login?callbackUrl=%2Fhistory&mode=signIn&oobCode=${oobCode}&apiKey=firebase-key`);
});

it("rejects an OOB code with no proof for that email before calling Firebase", async () => {
  const response = await post("email-link", { email, oobCode });
  expect(response.status).toBe(401);
  expect(mockDocument).toHaveBeenCalledWith(sha256(email));
  expect(fetchMock).not.toHaveBeenCalled();
});

it("redeems a valid OOB code and returns only a custom token", async () => {
  mockSnapshot.get.mockReturnValue([{ hash: sha256(oobCode), createdAt: Date.now() }]);
  fetchMock.mockResolvedValue(Response.json({ idToken: "email-token", localId: "ArcherABC" }));
  authMock.verifyIdToken.mockResolvedValue(identity("password"));
  authMock.createCustomToken.mockResolvedValue("custom-token");

  const response = await post("email-link", { email, oobCode });
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.has("X-Archery-Emulator")).toBe(false);
  expect(response.headers.has("Set-Cookie")).toBe(false);
  expect(await response.json()).toEqual({ customToken: "custom-token" });
  const [url, options] = fetchMock.mock.calls[0];
  expect(url.href).toBe("https://identitytoolkit.googleapis.com/v1/accounts:signInWithEmailLink?key=firebase-key");
  expect(JSON.parse(options.body)).toEqual({ email, oobCode });
  expect(authMock.verifyIdToken).toHaveBeenCalledWith("email-token", true);
  expect(authMock.createCustomToken).toHaveBeenCalledWith("ArcherABC", { archeryEmailLink: true });
  expect(authMock.createSessionCookie).not.toHaveBeenCalled();
});

it.each([identity("password"), identity("custom"), identity("custom", { archeryEmailLink: "true" })])(
  "rejects a session token without an accepted provider and claim",
  async token => {
    authMock.verifyIdToken.mockResolvedValue(token);
    expect((await post("session", { idToken: "unaccepted-token" })).status).toBe(401);
    expect(authMock.createSessionCookie).not.toHaveBeenCalled();
  },
);

it("creates the session cookie once Firebase Client Auth presents the custom sign-in ID token", async () => {
  authMock.verifyIdToken.mockResolvedValue(identity("custom", { archeryEmailLink: true }));
  authMock.createSessionCookie.mockResolvedValue("session-cookie");
  jest.mocked(ensureProfile).mockResolvedValue(true);

  const response = await post("session", { idToken: "custom-id-token" });
  expect(response.status).toBe(200);
  expect(authMock.createSessionCookie).toHaveBeenCalledWith("custom-id-token", { expiresIn: 1209600000 });
  expect(response.cookies.get("firebase-session")).toMatchObject({ value: "session-cookie", httpOnly: true, secure: true });
});
