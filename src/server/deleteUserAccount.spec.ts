/** @jest-environment node */

import { accounts, sessions, shoots, users, verificationTokens } from "@/db/schema";
import { closeDb, db, resetDb } from "@/db/testDb";
import { eq, sql } from "drizzle-orm";
import { deleteUserAccount } from "./deleteUserAccount";

jest.mock("@/db/client", () => jest.requireActual("@/db/testDb"));

const userId = "507f1f77bcf86cd799439012";
const otherUserId = "507f1f77bcf86cd799439013";
const email = "paul@example.com";
const otherEmail = "other@example.com";
const expires = new Date("2099-01-01T00:00:00Z");
const joinedAt = "2024-01-01T00:00:00.000Z";
const participant = (id: string, userId: string | null, guestName: string | null = null, score: number | null = null) => ({
  id,
  userId,
  guestName,
  guestNameNormalized: guestName?.toLowerCase() ?? null,
  pegColor: null,
  joinedAt,
  scores: [{ id: `${id}-score`, roundNumber: 1, score, scoredAt: null }],
});
const shootValues = { clubId: "carrowmore", totalStations: 28 };

beforeEach(resetDb);
afterAll(closeDb);

it("keeps shared shoots, participant IDs, and scores while deleting account records and solo shoots", async () => {
  await db.insert(users).values([
    { id: userId, name: "  Paul  ", email },
    { id: otherUserId, email: otherEmail },
  ]);
  const [, shared, withGuest, joined, empty] = await db.insert(shoots).values([
    { ...shootValues, createdBy: userId, participants: [participant("solo-paul", userId)] },
    { ...shootValues, createdBy: userId, participants: [participant("shared-paul", userId, null, 8), participant("shared-other", otherUserId)] },
    { ...shootValues, createdBy: userId, participants: [participant("guest-shoot-paul", userId), participant("guest-existing", null, "Paul")] },
    { ...shootValues, createdBy: otherUserId, version: 5, lastMutationId: "4be5c093-e83a-4cf1-b49a-0f36725f3824", participants: [participant("joined-paul", userId)] },
    { ...shootValues, createdBy: userId, participants: [] },
  ]).returning();
  await db.insert(accounts).values([
    { userId, type: "oidc", provider: "google", providerAccountId: "paul" },
    { userId: otherUserId, type: "oidc", provider: "google", providerAccountId: "other" },
  ]);
  await db.insert(sessions).values([
    { userId, expires, sessionToken: "paul-session" },
    { userId: otherUserId, expires, sessionToken: "other-session" },
  ]);
  await db.insert(verificationTokens).values([
    { identifier: email, expires, token: "paul-token" },
    { identifier: otherEmail, expires, token: "other-token" },
  ]);

  await expect(deleteUserAccount(userId)).resolves.toEqual({
    deletedShoots: 2,
    anonymizedShoots: 3,
  });

  const remainingShoots = await db
    .select({ id: shoots.id, createdBy: shoots.createdBy, version: shoots.version, lastMutationId: shoots.lastMutationId })
    .from(shoots);
  expect(remainingShoots).toHaveLength(3);
  expect(remainingShoots).toEqual(expect.arrayContaining([
    { id: shared.id, createdBy: userId, version: 1, lastMutationId: null },
    { id: withGuest.id, createdBy: userId, version: 1, lastMutationId: null },
    { id: joined.id, createdBy: otherUserId, version: 6, lastMutationId: null },
  ]));
  expect(remainingShoots.map(({ id }) => id)).not.toContain(empty.id);
  const [remainingShared] = await db.select().from(shoots).where(eq(shoots.id, shared.id));
  const [remainingWithGuest] = await db.select().from(shoots).where(eq(shoots.id, withGuest.id));
  const [remainingJoined] = await db.select().from(shoots).where(eq(shoots.id, joined.id));
  expect(remainingShared.participants).toEqual([
    participant("shared-paul", null, "Paul", 8),
    participant("shared-other", otherUserId),
  ]);
  expect(remainingWithGuest.participants).toEqual([
    participant("guest-shoot-paul", null, "Paul"),
    participant("guest-existing", null, "Paul"),
  ]);
  expect(remainingJoined.participants).toEqual([participant("joined-paul", null, "Paul")]);
  expect(await db.select({ id: users.id }).from(users)).toEqual([{ id: otherUserId }]);
  expect(await db.select({ userId: accounts.userId }).from(accounts)).toEqual([{ userId: otherUserId }]);
  expect(await db.select({ userId: sessions.userId }).from(sessions)).toEqual([{ userId: otherUserId }]);
  expect(await db.select({ identifier: verificationTokens.identifier }).from(verificationTokens))
    .toEqual([{ identifier: otherEmail }]);
});

it("uses the fallback guest name when the archer has no display name", async () => {
  await db.insert(users).values({ id: userId, name: "  " });
  const original = participant("former-user", userId);
  const [shoot] = await db.insert(shoots).values({ ...shootValues, createdBy: otherUserId, participants: [original] }).returning();
  await db.insert(verificationTokens).values({ identifier: otherEmail, expires, token: "other-token" });

  await expect(deleteUserAccount(userId)).resolves.toEqual({
    deletedShoots: 0,
    anonymizedShoots: 1,
  });

  const [updated] = await db.select().from(shoots).where(eq(shoots.id, shoot.id));
  expect(updated.participants).toEqual([{
    ...original,
    userId: null,
    guestName: "Deleted archer",
    guestNameNormalized: "deleted archer",
  }]);
  expect(await db.select({ identifier: verificationTokens.identifier }).from(verificationTokens))
    .toEqual([{ identifier: otherEmail }]);
});

it("rejects deletion of a missing user", async () => {
  await expect(deleteUserAccount(userId)).rejects.toThrow("User not found");
});

it("rolls back shoot and verification token changes if deleting the user fails", async () => {
  await db.insert(users).values({ id: userId, email });
  const [solo] = await db.insert(shoots).values({ ...shootValues, createdBy: userId, participants: [] }).returning();
  await db.insert(verificationTokens).values({ identifier: email, expires, token: "paul-token" });
  await db.execute(sql`CREATE TABLE blocked_deletions (user_id text REFERENCES users)`);

  try {
    await db.execute(sql`INSERT INTO blocked_deletions VALUES (${userId})`);
    await expect(deleteUserAccount(userId)).rejects.toThrow();

    expect(await db.select().from(shoots)).toEqual([solo]);
    expect(await db.select({ id: users.id }).from(users).where(eq(users.id, userId))).toEqual([{ id: userId }]);
    expect(await db.select({ identifier: verificationTokens.identifier }).from(verificationTokens))
      .toEqual([{ identifier: email }]);
  } finally {
    await db.execute(sql`DROP TABLE blocked_deletions`);
  }
});
