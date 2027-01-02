const mockAuth = jest.fn();

jest.mock("@/lib/auth", () => ({
  auth: mockAuth,
}));

// Next bootstraps this global in its server runtime.
import { AsyncLocalStorage } from "node:async_hooks";
Object.assign(globalThis, { AsyncLocalStorage });

import { config, proxy } from "./proxy";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";

describe("Proxy", () => {
  describe("config", () => {
    it.each([
      "/api/auth/signin/google",
      "/api/auth/callback/resend",
      "/offline",
      "/offline/",
      "/sw.js",
      "/favicon.ico",
      "/_next/static/example.js",
      "/_next/image",
      "/icons/apple-touch-icon.png",
      "/icons/favicon-32.png",
      "/icons/icon-192.png",
      "/icons/icon-512.png",
      "/icons/icon.svg",
      "/icon.svg",
      "/manifest.webmanifest",
      "/icons/apple-touch-icon.png?v=2",
      "/manifest.webmanifest?v=2",
    ])("serves %s without running the auth proxy", (path) => {
      expect(unstable_doesMiddlewareMatch({ config, url: `http://localhost:3000${path}` })).toBe(false);
    });

    it.each([
      "/",
      "/setup",
      "/history",
      "/login",
      "/login/check-email",
      "/shoot/shoot-1/1",
      "/icons-private",
      "/icon.svg/private",
      "/manifest.webmanifest/private",
      "/manifestXwebmanifest",
    ])("keeps the proxy active for %s", (path) => {
      expect(unstable_doesMiddlewareMatch({ config, url: `http://localhost:3000${path}` })).toBe(true);
    });
  });

  it("delegates page access to Auth.js by default", async () => {
    await proxy({} as never, {} as never);
    expect(mockAuth).toHaveBeenCalledWith({}, {});
  });
});
