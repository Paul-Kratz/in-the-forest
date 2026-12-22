/** @jest-environment node */
import { ObjectId } from "mongodb";
import { eq, sql } from "drizzle-orm";
import { users } from "@/db/schema";
import { db, closeDb, resetDb } from "@/db/testDb";
import { appendShoot, emptySnapshot, mapUser } from "./mongo-snapshot";
import { stageSnapshot } from "./stage-snapshot";

beforeEach(resetDb);
afterAll(closeDb);

it("keeps assigned numbers and numbers remaining accounts on import", async () => {
  const snapshot = emptySnapshot();
  const numbered = new ObjectId();
  const unnumbered = new ObjectId();
  snapshot.users.push(
    mapUser({ _id: numbered, name: "Numbered", userNumber: 42 }),
    mapUser({ _id: unnumbered, name: "Unnumbered" }),
  );
  await stageSnapshot(db, snapshot, "stage");
  expect(await db.select({ id: users.id, userNumber: users.userNumber }).from(users).orderBy(users.name))
    .toEqual([
      { id: numbered.toHexString(), userNumber: 42 },
      { id: unnumbered.toHexString(), userNumber: 43 },
    ]);
  const [next] = await db.insert(users).values({ name: "New" }).returning();
  expect(next.userNumber).toBe(44);
});

it("allocates sequential numbers without reusing a deleted account's number", async () => {
  const created = await Promise.all(["A", "B", "C"].map(async name => {
    const [user] = await db.insert(users).values({ name }).returning();
    return user;
  }));
  expect(created.map(user => user.userNumber).sort()).toEqual([1, 2, 3]);
  await db.delete(users).where(eq(users.userNumber, 3));
  const [next] = await db.insert(users).values({ name: "D" }).returning();
  expect(next.userNumber).toBe(4);
});

it("detects an unsafe sequence in verify mode and only advances it in write mode", async () => {
  const snapshot = emptySnapshot();
  snapshot.users.push(mapUser({ _id: new ObjectId(), userNumber: 8 }));
  await stageSnapshot(db, snapshot, "stage");
  await db.execute(sql`alter sequence public.users_user_number_seq restart with 8`);
  await expect(stageSnapshot(db, snapshot, "verify")).rejects.toThrow("sequence");
  await expect(stageSnapshot(db, snapshot, "verify")).rejects.toThrow("sequence");
  await stageSnapshot(db, snapshot, "stage");
  await expect(stageSnapshot(db, snapshot, "verify")).resolves.toBe("verified");
  const lower = emptySnapshot();
  await stageSnapshot(db, lower, "refresh");
  const [next] = await db.insert(users).values({ name: "Next" }).returning();
  expect(next.userNumber).toBe(9);
});

it("verifies all rows, applies source deletions, rolls back failures and refuses independent writes", async () => {
  const snapshot = emptySnapshot();
  const id = new ObjectId().toHexString();
  snapshot.users.push({
    id, name: "Archer", email: "archer@example.test", image: null, userNumber: null,
    emailVerified: new Date(), createdAt: null, updatedAt: null,
  });
  snapshot.sessions.push({ id: "original", sessionToken: "sample", userId: id, expires: new Date() });
  await expect(stageSnapshot(db, snapshot, "stage")).resolves.toBe("staged and verified");
  await expect(stageSnapshot(db, snapshot, "stage")).resolves.toBe("verified");

  const changed = { ...snapshot, sessions: [], users: [{ ...snapshot.users[0], name: "New" }] };
  await expect(stageSnapshot(db, changed, "stage")).rejects.toThrow("Nonempty");
  await expect(stageSnapshot(db, changed, "verify")).rejects.toThrow("differs");
  const invalid = { ...changed, users: [...changed.users, ...changed.users] };
  await expect(stageSnapshot(db, invalid, "refresh")).rejects.toThrow();
  await expect(stageSnapshot(db, snapshot, "verify")).resolves.toBe("verified");
  await expect(stageSnapshot(db, changed, "refresh")).resolves.toBe("staged and verified");
  await expect(stageSnapshot(db, changed, "verify")).resolves.toBe("verified");

  await db.update(users).set({ name: "Independent" });
  await expect(stageSnapshot(db, snapshot, "refresh")).rejects.toThrow("independent changes");
  expect((await db.select().from(users))[0].name).toBe("Independent");
});

it("preserves nested identities, ordering and zero scores and rejects unmapped fields or drift", () => {
  const zero = { _id: new ObjectId(), score: 0, roundNumber: 1, scoredAt: new Date() };
  const blank = { _id: new ObjectId(), score: null, roundNumber: 2, scoredAt: null };
  const shoot = {
    _id: new ObjectId(), createdBy: new ObjectId(), totalStations: 2, participantCount: 1,
    scoredCount: 1, totalScoreSlots: 2, firstScoredAt: zero.scoredAt,
    participants: [{ _id: new ObjectId(), guestName: "Guest", totalScore: 0, scoredCount: 1, scores: [zero, blank] }],
  };
  const snapshot = emptySnapshot();
  appendShoot(snapshot, shoot);
  expect(snapshot.scores).toMatchObject([
    { id: zero._id.toHexString(), score: 0, position: 0 },
    { id: blank._id.toHexString(), score: null, position: 1 },
  ]);
  expect(() => appendShoot(emptySnapshot(), { ...shoot, extra: true })).toThrow("Unexpected");
  expect(() => appendShoot(emptySnapshot(), { ...shoot, scoredCount: 0 })).toThrow("aggregates");
});

it("reserves numbers across deletions and late arrivals and rejects collisions", async () => {
  const snapshot = emptySnapshot();
  const first = mapUser({ _id: new ObjectId(), createdAt: new Date("2022-01-01") });
  const second = mapUser({ _id: new ObjectId(), createdAt: new Date("2023-01-01") });
  snapshot.users.push(second, first);
  await stageSnapshot(db, snapshot, "stage");
  const older = mapUser({ _id: new ObjectId(), createdAt: new Date("2021-01-01") });
  const changed = { ...snapshot, users: [second, older] };
  await expect(stageSnapshot(db, changed, "verify")).rejects.toThrow("Missing user number");
  await stageSnapshot(db, changed, "refresh");
  expect(await db.select().from(users).orderBy(users.userNumber)).toEqual([
    { ...second, userNumber: 2 }, { ...older, userNumber: 3 },
  ]);
  const conflict = { ...changed, users: [second, { ...older, userNumber: 1 }] };
  await expect(stageSnapshot(db, conflict, "refresh")).rejects.toThrow("Conflicting");
  await expect(stageSnapshot(db, changed, "verify")).resolves.toBe("verified");
  await stageSnapshot(db, snapshot, "refresh");
  expect(await db.select().from(users).orderBy(users.userNumber)).toEqual([
    { ...first, userNumber: 1 }, { ...second, userNumber: 2 },
  ]);
});

it("detects exhaustion even after the last account was removed", async () => {
  await db.execute(sql`select setval('public.users_user_number_seq', 2147483647, true)`);
  await expect(stageSnapshot(db, emptySnapshot(), "verify")).rejects.toThrow("exhausted");
});
