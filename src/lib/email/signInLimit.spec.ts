/** @jest-environment node */

import { eq } from "drizzle-orm";
import { verificationTokens } from "@/db/schema";
import { closeDb, db, resetDb } from "@/db/testDb";
import { canSendSignInLink, linkLifetimeSeconds } from "./signInLimit";

jest.mock("@/db/client", () => jest.requireActual("@/db/testDb"));

beforeEach(resetDb);
afterAll(closeDb);

it("limits each address to three recent outstanding links and frees a slot on redemption", async () => {
  const email = "archer@example.com";
  const send = async (token: string, minutesAgo: number) => {
    const expires = new Date(Date.now() + (linkLifetimeSeconds - minutesAgo * 60) * 1000);
    await db.insert(verificationTokens).values({ identifier: email, token, expires });
  };
  await send("older", 16);
  await send("first", 14);
  await send("second", 1);
  expect(await canSendSignInLink(email)).toBe(true);
  await send("third", 0);
  expect(await canSendSignInLink(email)).toBe(false);
  expect(await canSendSignInLink("another@example.com")).toBe(true);
  await db.delete(verificationTokens).where(eq(verificationTokens.token, "first"));
  expect(await canSendSignInLink(email)).toBe(true);
});
