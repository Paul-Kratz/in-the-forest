/** @jest-environment node */
import "fake-indexeddb/auto";
import { localDb, type LocalShoot } from "./storage";
import { createTestShootData } from "@/testFixtures/shoot";
import { formats } from "@/lib/scoringFormats";
import { getLocalShoot, hasPendingScores, saveLocalScore, saveLocalShoot, savePosition } from "./scoreQueue";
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

it("sees a save already started when checking the queue immediately", async () => {
  await saveLocalShoot(card);
  const write = saveLocalScore(input);
  const pending = await hasPendingScores({ shootId: card.id });
  await write;
  expect(pending).toBe(true);
});

it("wraps to the next unscored archer, skips misses and stays on a cleared score", async () => {
  const participants = ["A", "B", "C"].map(id => ({
    ...shoot.participants[0],
    id,
    scores: [
      { roundNumber: 2, score: 20 },
      { roundNumber: 1, score: id === "A" ? 0 : null },
    ],
  }));
  await saveLocalShoot({ ...card, shoot: { ...shoot, participants } });
  const selected = async () => (await localDb.shoots.get(card.id))?.selectedParticipantId;

  await saveLocalScore({ ...input, participantId: "C" });
  expect(await selected()).toBe("B");
  await saveLocalScore({ ...input, participantId: "C", score: null });
  expect(await selected()).toBe("C");
  await saveLocalScore({ ...input, participantId: "B", score: 10 });
  expect(await selected()).toBe("C");
  await saveLocalScore({ ...input, participantId: "C", score: 14 });
  expect(await selected()).toBe("C");
});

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

it("keeps edits on separate shoots independent", async () => {
  await saveLocalShoot(card);
  await saveLocalScore(input);
  const first = await localDb.pendingScores.toArray();
  await saveLocalShoot({ ...card, id: "another", shoot: { ...shoot, id: "another" } });
  await saveLocalScore({ ...input, shootId: "another", score: 10 });
  await syncNextScore(localDb, "another", card.userId, async ({ mutationId }) => ({ mutationId, version: 8 }));
  expect(await localDb.pendingScores.toArray()).toEqual(first);
  expect((await getLocalShoot(card.id, card.userId))?.shoot.__v).toBe(7);
  expect((await getLocalShoot("another", card.userId))?.shoot.__v).toBe(8);
});

it("retains the saved rules and pending score when reopening a shoot", async () => {
  const scoringFormat = formats.find(f => f.id === "ifaf_sbg")!;
  await saveLocalShoot({ ...card, shoot: { ...shoot, scoringFormat } });
  await saveLocalScore({ ...input, score: 24 });
  await saveLocalShoot(card);
  const resumed = await getLocalShoot(card.id, card.userId);
  expect(resumed?.shoot.scoringFormat).toEqual(scoringFormat);
  expect(resumed?.shoot.participants[0].scores[0].score).toBe(24);
  expect(await localDb.pendingScores.count()).toBe(1);
});

it("keeps the first arrow on resume and advances only after the second result", async () => {
  const scoringFormat = formats.find(f => f.id === "wa_3d");
  const participants = ["A", "B"].map(id => ({
    ...shoot.participants[0], id, scoredCount: 0, totalScore: 0, scores: [{ roundNumber: 1, score: null }],
  }));
  const saved = { ...card, shoot: { ...shoot, participants, scoringFormat } };
  const first = { ...input, participantId: "A", arrowNumber: 1, score: 10 };
  const second = { ...first, arrowNumber: 2, score: 0 };
  await saveLocalShoot(saved);
  await saveLocalScore(first);
  const resumed = await saveLocalShoot(saved);
  expect(resumed.selectedParticipantId).toBe("A");
  expect(resumed.shoot.participants[0].scores[0]).toMatchObject({ arrows: [10, null], score: null });
  expect(resumed.shoot.scoredCount).toBe(0);
  await saveLocalScore(second);
  const complete = await getLocalShoot(card.id, card.userId);
  expect(complete?.selectedParticipantId).toBe("B");
  expect(complete?.shoot.participants[0].scores[0]).toMatchObject({ arrows: [10, 0], score: 10 });
  expect(complete?.shoot.scoredCount).toBe(1);
  await saveLocalScore({ ...second, score: null });
  const cleared = await getLocalShoot(card.id, card.userId);
  expect(cleared?.selectedParticipantId).toBe("A");
  expect(cleared?.shoot.participants[0].scores[0]).toMatchObject({ arrows: [10, null], score: null });
  expect(cleared?.shoot.scoredCount).toBe(0);
  expect(await localDb.pendingScores.toArray()).toMatchObject([first, second, { ...second, score: null }]);
});
