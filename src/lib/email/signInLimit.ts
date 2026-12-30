import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db/client";
import { verificationTokens } from "@/db/schema";

export const linkLifetimeSeconds = 24 * 60 * 60;

export async function canSendSignInLink(email: string) {
  // Auth.js stores expiry rather than creation time and deletes redeemed links.
  const cutoff = new Date(Date.now() + (linkLifetimeSeconds - 15 * 60) * 1000);
  const outstanding = await db.$count(verificationTokens, and(
    eq(verificationTokens.identifier, email),
    gt(verificationTokens.expires, cutoff),
  ));
  return outstanding < 3;
}
