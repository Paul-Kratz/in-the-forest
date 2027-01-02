/** @jest-environment node */

import type { NextRequest } from "next/server";
import { handlers } from "@/lib/auth";
import { GET, POST } from "./route";

jest.mock("@/lib/auth", () => ({ handlers: { GET: jest.fn(), POST: jest.fn() } }));

const fetchMock = jest.fn();
const originalFetch = global.fetch;
const originalEnv = process.env;
const success = { success: true, hostname: "score.example", action: "login" };

function signIn(path = "signin/google", token = "fresh-token") {
  return new Request("https://score.example/api/auth/" + path, {
    method: "POST",
    body: new URLSearchParams({ csrfToken: "csrf", turnstileToken: token }),
  }) as NextRequest;
}

beforeEach(() => {
  jest.resetAllMocks();
  process.env = { ...originalEnv, TURNSTILE_SECRET_KEY: "server-only" };
  global.fetch = fetchMock;
  jest.mocked(handlers.POST).mockResolvedValue(new Response("auth"));
});
afterEach(() => {
  global.fetch = originalFetch;
  process.env = originalEnv;
});

it.each(["google", "resend"])("verifies %s before handing the original POST to Auth.js", async provider => {
  fetchMock.mockResolvedValue(Response.json(success));
  const request = signIn("signin/" + provider);
  expect(await (await POST(request)).text()).toBe("auth");
  const [url, options] = fetchMock.mock.calls[0];
  expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
  expect(options.method).toBe("POST");
  expect(Object.fromEntries(options.body)).toEqual({ secret: "server-only", response: "fresh-token" });
  expect(handlers.POST).toHaveBeenCalledWith(request);
  expect((await request.formData()).get("csrfToken")).toBe("csrf");
});

it.each(["signin/resend", "signin/google", "signin//google/"])("rejects empty tokens for %s", async path => {
  const response = await POST(signIn(path, ""));
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ url: "https://score.example/login?error=Turnstile" });
  expect(fetchMock).not.toHaveBeenCalled();
  expect(handlers.POST).not.toHaveBeenCalled();
});

it.each([
  { ...success, success: false, "error-codes": ["timeout-or-duplicate"] },
  { ...success, action: "another-action" },
  { ...success, hostname: "different.example" },
  { success: true, hostname: "example.com" },
])("rejects invalid verification results %j", async result => {
  fetchMock.mockResolvedValue(Response.json(result));
  expect((await POST(signIn())).status).toBe(403);
  expect(handlers.POST).not.toHaveBeenCalled();
});

it("fails closed on unavailable verification, missing config, or a dummy secret", async () => {
  fetchMock.mockRejectedValueOnce(new Error("timeout"));
  expect((await POST(signIn())).status).toBe(403);
  delete process.env.TURNSTILE_SECRET_KEY;
  expect((await POST(signIn())).status).toBe(403);
  process.env.TURNSTILE_SECRET_KEY = "1x0000000000000000000000000000000AA";
  expect((await POST(signIn())).status).toBe(403);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(handlers.POST).not.toHaveBeenCalled();
});

it.each(["session", "signout", "callback/google", "callback/resend"])("leaves %s and all GET requests alone", async path => {
  const get = new Request("https://score.example/api/auth/" + path) as NextRequest;
  await GET(get);
  expect(handlers.GET).toHaveBeenCalledWith(get);
  const request = signIn(path, "");
  await POST(request);
  expect(handlers.POST).toHaveBeenCalledWith(request);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("can use the dummy pair only in development on loopback, even if the flag is deployed", async () => {
  for (const mode of ["development", "production"] as const) {
    process.env = { ...process.env, NODE_ENV: mode, NEXT_PUBLIC_TURNSTILE_TEST: "1" };
    await jest.isolateModulesAsync(async () => {
      const { verifyTurnstile } = await import("@/lib/turnstile");
      fetchMock.mockImplementation(async () => Response.json({ success: true, hostname: "example.com" }));
      const local = new Request("http://localhost:3000/api/auth/signin/google", {
        method: "POST",
        body: new URLSearchParams({ turnstileToken: "test" }),
      });
      expect(await verifyTurnstile(local)).toBe(mode === "development");
      expect(await verifyTurnstile(signIn())).toBe(false);
    });
  }
});
