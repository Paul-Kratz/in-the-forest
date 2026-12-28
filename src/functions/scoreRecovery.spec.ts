/** @jest-environment node */
import "fake-indexeddb/auto";
import { localDb, type LocalShoot } from "@/db/localDb";
import { createTestShootData } from "@/testFixtures/shoot";
import { resolvePendingScores, reviewPendingScores } from "./scoreRecovery";
import { syncNextScore } from "./syncNextScore";

const shoot = createTestShootData({ __v: 7 });
const userId = shoot.createdBy;
const { id: shootId } = shoot;
const local: LocalShoot = {
  id: shootId, userId, shoot, currentStation: 2,
  selectedParticipantId: shoot.participants[0].id, syncVersion: 1,
};
const edit = {
  mutationId: "old-head", shootId, userId, participantId: shoot.participants[0].id,
  roundNumber: 1, score: 0, createdAt: 123, expectedVersion: 7,
};
const fetchMock = jest.spyOn(global, "fetch");
const requestLock = jest.fn(async (_key: string, _options: object, run: (lock: object | null) => unknown) => run({}));

function serverResponse(server = createTestShootData({ __v: 8 }), owner = true) {
  return new Response(JSON.stringify(server), owner ? { headers: { "X-Score-Sync": "1" } } : {});
}

beforeAll(() => {
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request: requestLock } });
});

beforeEach(async () => {
  requestLock.mockClear();
  fetchMock.mockReset().mockImplementation(async () => serverResponse());
  await localDb.shoots.clear();
  await localDb.pendingScores.clear();
  await localDb.shoots.add(local);
  await localDb.pendingScores.bulkAdd([
    edit,
    { ...edit, mutationId: "correction", score: null, createdAt: 456, expectedVersion: undefined },
  ]);
});

afterAll(async () => {
  fetchMock.mockRestore();
  await localDb.delete();
});

it("shows each ordered local edit against the owner-authorized server value without writing", async () => {
  const review = await reviewPendingScores(shootId, userId);

  expect(review).toMatchObject({
    serverStatus: "active",
    serverVersion: 8,
    rows: [
      { participant: "Alice (you)", station: 1, localScore: 0, serverScore: 20 },
      { participant: "Alice (you)", station: 1, localScore: null, serverScore: 20 },
    ],
  });
  expect(requestLock).toHaveBeenCalledWith(`archery-score:${shootId}`, { ifAvailable: true }, expect.any(Function));
  expect(fetchMock).toHaveBeenCalledWith(`/api/shoot/${shootId}`, expect.objectContaining({ cache: "no-store" }));
  expect(await localDb.pendingScores.toArray()).toEqual(review.pending);
  expect(await localDb.shoots.get(shootId)).toEqual(local);
});

it("replays with fresh IDs and the reviewed revision while preserving the ordered values and times", async () => {
  const otherStationScore = { roundNumber: 2, score: 16, scoredAt: new Date("2026-03-01") };
  const server = createTestShootData({
    __v: 8,
    participants: [{
      ...shoot.participants[0],
      scores: [shoot.participants[0].scores[0], otherStationScore],
    }],
  });
  fetchMock.mockImplementation(async () => serverResponse(server));
  const review = await reviewPendingScores(shootId, userId);
  await resolvePendingScores(review, "replay");

  const queue = await localDb.pendingScores.toArray();
  expect(queue).toMatchObject([
    { score: 0, createdAt: 123, expectedVersion: 8 },
    { score: null, createdAt: 456 },
  ]);
  expect(queue[1].expectedVersion).toBeUndefined();
  expect(queue.map((entry) => entry.mutationId)).toEqual([expect.any(String), expect.any(String)]);
  expect(queue.map((entry) => entry.mutationId)).not.toEqual(review.pending.map((entry) => entry.mutationId));
  expect(new Set(queue.map((entry) => entry.mutationId)).size).toBe(2);
  expect(await localDb.shoots.get(shootId)).toMatchObject({
    currentStation: 2, shoot: {
      __v: 8, scoredCount: 1, participants: [{
        totalScore: 16,
        scores: [
          { roundNumber: 1, score: null, scoredAt: null },
          { roundNumber: 2, score: 16 },
        ],
      }],
    },
  });

  // If the server advances after the second GET, the sender still uses the reviewed revision.
  const send = jest.fn().mockRejectedValue(new Error("Version conflict"));
  await expect(syncNextScore(localDb, shootId, userId, send)).rejects.toThrow("Version conflict");
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ expectedVersion: 8, mutationId: queue[0].mutationId }));
  expect(await localDb.pendingScores.toArray()).toEqual(queue);
});

it("requires a fresh review when the server advances before the user chooses replay", async () => {
  const review = await reviewPendingScores(shootId, userId);
  fetchMock.mockResolvedValueOnce(serverResponse(createTestShootData({ __v: 9 })));

  await expect(resolvePendingScores(review, "replay")).rejects.toThrow("changed since your review");
  expect(await localDb.pendingScores.toArray()).toEqual(review.pending);
  expect(await localDb.shoots.get(shootId)).toEqual(local);
});

it("keeps the original card and queue if writing the replacement fails", async () => {
  const review = await reviewPendingScores(shootId, userId);
  const duplicateIds = jest.spyOn(crypto, "randomUUID").mockReturnValue("11111111-1111-4111-8111-111111111111");
  try {
    await expect(resolvePendingScores(review, "replay")).rejects.toThrow();
    expect(await localDb.pendingScores.toArray()).toEqual(review.pending);
    expect(await localDb.shoots.get(shootId)).toEqual(local);
  } finally {
    duplicateIds.mockRestore();
  }
});

it.each(["replay", "export", "discard"] as const)("refuses to %s a queue changed after review", async (action) => {
  const review = await reviewPendingScores(shootId, userId);
  await localDb.pendingScores.update(review.pending[0].id!, { score: 5 });

  await expect(resolvePendingScores(review, action)).rejects.toThrow("saved scores changed");
  expect(await localDb.pendingScores.toArray()).toMatchObject([{ score: 5 }, { score: null }]);
  expect(await localDb.shoots.get(shootId)).toEqual(local);
});

it("requires an owner-marked server response even when the response contains the same shoot and owner IDs", async () => {
  fetchMock.mockResolvedValueOnce(serverResponse(shoot, false));
  await expect(reviewPendingScores(shootId, userId)).rejects.toThrow("Sign in as the shoot owner");
});

it("requires renewed owner access before exporting after a session change", async () => {
  const review = await reviewPendingScores(shootId, userId);
  fetchMock.mockResolvedValueOnce(new Response("{}", { status: 403 }));
  await expect(resolvePendingScores(review, "export")).rejects.toThrow("Sign in as the shoot owner");
  expect(await localDb.pendingScores.toArray()).toEqual(review.pending);
});

it("exports all corrections for one station in queue order", async () => {
  await localDb.pendingScores.clear();
  await localDb.pendingScores.bulkAdd([
    { ...edit, score: 20 },
    { ...edit, mutationId: "correction", score: 14, createdAt: 124 },
    { ...edit, mutationId: "clear", score: null, createdAt: 122 },
  ]);
  const review = await reviewPendingScores(shootId, userId);
  const data = await resolvePendingScores(review, "export");
  expect(JSON.parse(data!)).toMatchObject({
    pendingScores: [
      { station: 1, localScore: 20, enteredAt: 123 },
      { station: 1, localScore: 14, enteredAt: 124 },
      { station: 1, localScore: null, enteredAt: 122 },
    ],
  });
});

it("keeps a completed shoot available for export and prevents replay", async () => {
  fetchMock.mockImplementation(async () => serverResponse(createTestShootData({ __v: 8, completed: true })));
  const review = await reviewPendingScores(shootId, userId);

  expect(review.serverStatus).toBe("completed");
  await expect(resolvePendingScores(review, "replay")).rejects.toThrow("Review the scores again");
  const data = await resolvePendingScores(review, "export");
  expect(JSON.parse(data!)).toMatchObject({
    serverVersion: 8,
    pendingScores: [{ localScore: 0 }, { localScore: null }],
  });
  expect(await localDb.pendingScores.toArray()).toEqual(review.pending);
});

it("verifies the live session on a deleted shoot before revealing or discarding edits", async () => {
  const missing = () => new Response("{}", { status: 404 });
  fetchMock.mockResolvedValueOnce(missing()).mockResolvedValueOnce(new Response('{"user":{"id":"another"}}'));
  await expect(reviewPendingScores(shootId, userId)).rejects.toThrow("Sign in as the shoot owner");

  fetchMock.mockImplementation(async (url) => url === "/api/auth/session"
    ? new Response(JSON.stringify({ user: { id: userId } }))
    : missing());
  const review = await reviewPendingScores(shootId, userId);
  expect(review).toMatchObject({ serverStatus: "deleted", serverVersion: null });
  await expect(resolvePendingScores(review, "replay")).rejects.toThrow("Review the scores again");
  await resolvePendingScores(review, "discard");
  expect(fetchMock).toHaveBeenCalledWith("/api/auth/session", expect.objectContaining({ cache: "no-store" }));
  expect(await localDb.pendingScores.count()).toBe(0);
  expect(await localDb.shoots.get(shootId)).toBeUndefined();
});
