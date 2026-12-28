/** @jest-environment node */

jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));

import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { config } from "./proxy";

it.each(["/offline", "/offline?shootId=507f1f77bcf86cd799439011", "/offline/", "/sw.js"])(
  "keeps the generic offline resource %s outside the gate and authentication proxy",
  (url) => expect(unstable_doesMiddlewareMatch({ config, url })).toBe(false),
);

it.each(["/", "/shoot/507f1f77bcf86cd799439011/1", "/offline/private", "/offline-other"])(
  "preserves the gate and authentication proxy for %s",
  (url) => expect(unstable_doesMiddlewareMatch({ config, url })).toBe(true),
);
