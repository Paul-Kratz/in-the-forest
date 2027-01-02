import NextAuth, { type NextAuthConfig } from "next-auth";
import type { NextRequest } from "next/server";
import type { Session } from "next-auth";
import Resend from "next-auth/providers/resend";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { users, accounts, sessions, verificationTokens } from "@/db/schema";
import { db } from "@/db/client";
import { canSendSignInLink } from "./email/signInLimit";
import { sendSignInEmail } from "@/lib/email/sendSignInEmail";

jest.mock("next-auth", () => ({ __esModule: true, default: jest.fn(() => ({})) }));
jest.mock("next-auth/providers/google", () => ({ __esModule: true, default: jest.fn() }));
jest.mock("next-auth/providers/resend", () => ({ __esModule: true, default: jest.fn() }));
jest.mock("./email/signInLimit", () => ({ canSendSignInLink: jest.fn(), linkLifetimeSeconds: 86400 }));
jest.mock("@auth/drizzle-adapter", () => ({ DrizzleAdapter: jest.fn(() => ({})) }));
jest.mock("@/db/client", () => ({ db: {} }));

import "./auth";

const config = jest.mocked(NextAuth).mock.calls[0][0] as NextAuthConfig;

it("uses the PostgreSQL adapter with database sessions", () => {
  expect(DrizzleAdapter).toHaveBeenCalledWith(db, {
    usersTable: users,
    accountsTable: accounts,
    sessionsTable: sessions,
    verificationTokensTable: verificationTokens,
  });
  expect(config.adapter).toBe(jest.mocked(DrizzleAdapter).mock.results[0].value);
  expect(config.session?.strategy).toBe("database");
});

it("keeps archer identity while projecting out database-only session fields", async () => {
  const user = {
    id: "507f1f77bcf86cd799439012",
    email: "archer@example.com",
    name: "Archer",
    image: null,
    emailVerified: null,
    userNumber: 1,
  };
  const expires = new Date("2099-01-01T00:00:00.000Z");
  const session = { user, expires, sessionToken: "private-token", userId: user.id };

  const sessionCallback = config.callbacks!.session!;
  const result = await sessionCallback({ session, user } as unknown as Parameters<typeof sessionCallback>[0]);

  expect(result).toEqual({
    user: { id: user.id, name: user.name, email: user.email, image: null, userNumber: 1 },
    expires: expires.toISOString(),
  });
});

it("logs the authentication error type without its message or details", () => {
  const logger = jest.spyOn(console, "error").mockImplementation(() => {});
  const error = new Error("SQL parameters: private-token");
  error.name = "AdapterError";

  try {
    config.logger!.error!(error);
    expect(logger).toHaveBeenCalledWith("Authentication failed", "AdapterError");
  } finally {
    logger.mockRestore();
  }
});

it("wires the branded email sender into the existing Resend provider", () => {
  expect(Resend).toHaveBeenCalledWith({
    from: process.env.AUTH_EMAIL,
    maxAge: 86400,
    sendVerificationRequest: sendSignInEmail,
  });
});

it("configures all default entry/error/confirmation surfaces to use the custom pages", () => {
  expect(config.pages).toEqual({ signIn: "/login", error: "/login", verifyRequest: "/login/check-email" });
});

it.each([
  ["/login", true], ["/login/check-email", true], ["/", false],
  ["/history", false], ["/shoot/123/1", false], ["/login/private", false],
])("authorizes unauthenticated requests to %s: %s", async (path, allowed) => {
  const result = await config.callbacks!.authorized!({
    auth: null, request: { url: `http://localhost${path}` } as NextRequest,
  });
  expect(result).toBe(allowed);
});

it("still authorizes a signed-in archer to view their shoot", async () => {
  expect(await config.callbacks!.authorized!({
    auth: { user: { id: "archer-1" }, expires: "2099-01-01" },
    request: { url: "http://localhost/shoot/123/1" } as NextRequest,
  })).toBe(true);
});

const authorize = (auth: unknown) => config.callbacks!.authorized!({
  auth: auth as Session | null,
  request: { url: "https://example.com/history" } as NextRequest,
});

it.each([
  null,
  {},
  { message: "There was a problem with the server configuration." },
  { user: null },
  { user: {} },
  { user: { id: "" } },
  { user: { id: "   " } },
  { user: { id: 123 } },
])("denies absent, malformed or configuration-error sessions: %j", async (session) => {
  expect(await authorize(session)).toBe(false);
});

it("allows a valid signed-in archer", async () => {
  expect(await authorize({ user: { id: "archer-1" }, expires: "2099-01-01" })).toBe(true);
});

it("checks email limits only when requesting a link, never on redemption or Google sign-in", async () => {
  const signIn = config.callbacks!.signIn!;
  const user = { id: "1", email: "archer@example.com" };
  const request = { user, account: null, email: { verificationRequest: true as const } };
  jest.mocked(canSendSignInLink).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  expect(await signIn(request)).toBe(false);
  expect(canSendSignInLink).toHaveBeenCalledWith(user.email);
  expect(await signIn(request)).toBe(true);
  expect(await signIn({ user, account: null })).toBe(true);
  expect(canSendSignInLink).toHaveBeenCalledTimes(2);
});
