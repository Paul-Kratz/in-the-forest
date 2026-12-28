/** @jest-environment node */
import "fake-indexeddb/auto";
import { localDb, type LocalShoot } from "@/db/localDb";
import { createTestShootData } from "@/testFixtures/shoot";
import { saveLocalScore, saveLocalShoot, savePosition } from "./localDb";
import { syncNextScore } from "./syncNextScore";

const shoot = createTestShootData({ __v: 7 });
const card: LocalShoot = {
  id: shoot.id, userId: shoot.createdBy, shoot, currentStation: 1,
  selectedParticipantId: null, syncVersion: 1,
};
const input = {
  shootId: shoot.id, userId: card.userId, participantId: shoot.participants[0].id,
  roundNumber: 1, score: 0,
};

beforeEach(async () => {
  await localDb.shoots.clear();
  await localDb.pendingScores.clear();
});
afterAll(() => localDb.delete());

it("ignores an older GET that finishes after confirmation", async () => {
  await saveLocalShoot(card);
  await saveLocalScore(input);
  await syncNextScore(localDb, card.id, card.userId, async ({ mutationId }) => ({
    mutationId, version: 8,
  }));
  const saved = await saveLocalShoot(card);
  expect(saved.shoot.__v).toBe(8);
  expect(saved.shoot.participants[0].scores[0].score).toBe(0);
});

it("retains pre-protocol pending scores without automatically sending or rebasing them", async () => {
  const legacy = { ...card, syncVersion: undefined };
  await localDb.shoots.put(legacy);
  await localDb.pendingScores.add({ ...input, mutationId: "older", createdAt: 123 });
  expect(await saveLocalShoot(card)).toEqual(legacy);
  const send = jest.fn();
  await expect(syncNextScore(localDb, card.id, card.userId, send)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  await expect(saveLocalScore(input)).rejects.toThrow();
  expect(await localDb.pendingScores.count()).toBe(1);
});

it("keeps the active station and archer when a second tab fetches the card", async () => {
  await saveLocalShoot(card);
  await savePosition(card.id, card.userId, 2, input.participantId);
  const reopened = await saveLocalShoot(card);
  expect(reopened).toMatchObject({ currentStation: 2, selectedParticipantId: input.participantId });
});

it("does not start a second queue over pending work", async () => {
  await saveLocalShoot(card);
  await saveLocalScore(input);
  await saveLocalShoot({ ...card, id: "another", shoot: { ...shoot, id: "another" } });
  await expect(saveLocalScore({ ...input, shootId: "another" })).rejects.toThrow(/other shoot/);
  expect(await localDb.pendingScores.count()).toBe(1);
});
