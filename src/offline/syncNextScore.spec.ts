/** @jest-environment node */
import "fake-indexeddb/auto";
import { createLocalDb } from "./storage";
import { createTestShootData } from "@/testFixtures/shoot";
import { syncNextScore, type ScoreRequest } from "./syncNextScore";

const db = createLocalDb("score-sync-test");
const shoot = createTestShootData();
const { id: shootId, createdBy: userId } = shoot;
const edit = {
  shootId, userId, participantId: shoot.participants[0].id, roundNumber: 1,
  score: 20, mutationId: "first", createdAt: 1000,
};
const confirm = async ({ mutationId, expectedVersion }: ScoreRequest) => ({
  mutationId, version: expectedVersion + 1,
});

beforeEach(async () => {
  await db.pendingScores.clear();
  await db.shoots.put({
    id: shootId, userId, shoot, syncVersion: 1, currentStation: 1, selectedParticipantId: null,
  });
  await db.pendingScores.add({ ...edit });
});

afterAll(() => db.delete());

it("retries the same request after a lost response and stops when empty", async () => {
  const pending = await db.pendingScores.toArray();
  const send = jest.fn(confirm).mockRejectedValueOnce(new Error("Response lost"));
  await expect(syncNextScore(db, shootId, userId, send)).rejects.toThrow("Response lost");
  expect(await db.pendingScores.toArray()).toEqual(pending);
  expect(await syncNextScore(db, shootId, userId, send)).toBe(true);
  expect(await syncNextScore(db, shootId, userId, send)).toBe(false);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
  expect(send.mock.calls[0][0]).toEqual({
    shootId, participantId: edit.participantId, roundNumber: 1, score: 20,
    mutationId: "first", createdAt: 1000, expectedVersion: 0,
  });
});

it("leaves a late receipt for the next screen to retry after navigation", async () => {
  const pending = await db.pendingScores.toArray();
  const controller = new AbortController();
  const send = jest.fn(async (request: ScoreRequest) => {
    controller.abort();
    return confirm(request);
  });
  await expect(syncNextScore(db, shootId, userId, send, controller.signal)).rejects.toThrow();
  expect(await db.pendingScores.toArray()).toEqual(pending);
  expect((await db.shoots.get(shootId))?.shoot.__v).toBe(0);
  await syncNextScore(db, shootId, userId, send);
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  expect(await db.pendingScores.count()).toBe(0);
});

it("preserves a correction made during the send and uses the next version for it", async () => {
  await syncNextScore(db, shootId, userId, async (request) => {
    await db.shoots.update(shootId, {
      "shoot.participants.0.scores.0.score": 0, selectedParticipantId: edit.participantId,
    });
    await db.pendingScores.add({ ...edit, mutationId: "second", score: 0 });
    return confirm(request);
  });

  const card = await db.shoots.get(shootId);
  expect(card).toMatchObject({ shoot: { __v: 1 }, selectedParticipantId: edit.participantId });
  expect(card?.shoot.participants[0].scores[0].score).toBe(0);
  const send = jest.fn(confirm);
  await syncNextScore(db, shootId, userId, send);
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ mutationId: "second", score: 0, expectedVersion: 1 }));
});

it.each([{ mutationId: "wrong", version: 1 }, { mutationId: "first", version: 2 }])(
  "keeps the edit on a mismatched receipt %j", async (receipt) => {
    await expect(syncNextScore(db, shootId, userId, async () => receipt)).rejects.toThrow();
    expect(await db.pendingScores.count()).toBe(1);
    expect((await db.shoots.get(shootId))?.shoot.__v).toBe(0);
  },
);

it("never lets a late confirmation remove the next edit", async () => {
  await db.pendingScores.add({ ...edit, mutationId: "second", score: null });
  await expect(syncNextScore(db, shootId, userId, async (request) => {
    await syncNextScore(db, shootId, userId, confirm);
    return confirm(request);
  })).rejects.toThrow();
  expect(await db.pendingScores.toArray()).toMatchObject([{ mutationId: "second", score: null }]);
});

it("never sends another owner's scores", async () => {
  const send = jest.fn(confirm);
  await expect(syncNextScore(db, shootId, "another-user", send)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
});

it.each([-1, 0.5, Number.NaN])("keeps scores on the device when the saved revision is %s", async version => {
  await db.shoots.update(shootId, { "shoot.__v": version });
  const send = jest.fn(confirm);
  await expect(syncNextScore(db, shootId, userId, send)).rejects.toThrow("Score version conflict");
  expect(send).not.toHaveBeenCalled();
  expect(await db.pendingScores.count()).toBe(1);
});

it("keeps an older queued edit if its saved version disagrees with the card", async () => {
  await db.pendingScores.where("shootId").equals(shootId).modify({ expectedVersion: 1 });
  const send = jest.fn(confirm);
  await expect(syncNextScore(db, shootId, userId, send)).rejects.toThrow("Score version conflict");
  expect(send).not.toHaveBeenCalled();
  expect(await db.pendingScores.toArray()).toMatchObject([{ ...edit, expectedVersion: 1 }]);
});

it("resumes a previously saved request using the card revision", async () => {
  const olderCard = { ...(await db.shoots.get(shootId))!, serverVersion: 0 };
  await db.shoots.put(olderCard);
  await db.pendingScores.where("shootId").equals(shootId).modify({ expectedVersion: 0 });
  await syncNextScore(db, shootId, userId, confirm);
  await db.pendingScores.add({ ...edit, mutationId: "next", score: 0 });
  const send = jest.fn(confirm);
  await syncNextScore(db, shootId, userId, send);
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ expectedVersion: 1 }));
  expect((await db.shoots.get(shootId))?.shoot.__v).toBe(2);
});
