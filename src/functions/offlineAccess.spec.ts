import "fake-indexeddb/auto";
import { deserialize, serialize } from "node:v8";
import { localDb } from "@/db/localDb";
import { createTestShootData } from "@/testFixtures/shoot";
import { saveLocalScore, saveLocalShoot } from "./localDb";
import { clearFinishedShoot, forgetOfflineShoot, offlineGrant, offlineRevision, restoreOfflineShoot, rememberShoot } from "./offlineAccess";

const shoot = createTestShootData();
const card = { id: shoot.id, userId: shoot.createdBy, shoot, currentStation: 2,
  selectedParticipantId: null, syncVersion: 1 as const };
const grant = { shootId: card.id, userId: card.userId, expires: new Date(Date.now() + 60000).toISOString() };
const signal = new AbortController().signal;
const request = jest.fn();

beforeAll(() => {
  global.structuredClone ??= (value) => deserialize(serialize(value));
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
});
beforeEach(async () => {
  localStorage.clear();
  request.mockImplementation((_name, run) => run());
  await localDb.pendingScores.clear();
  await localDb.shoots.clear();
  await saveLocalShoot(card);
});
afterAll(() => localDb.delete());

it("restores only the verified, unexpired owner and shoot", async () => {
  expect(await restoreOfflineShoot(card.id, card.userId)).toBeUndefined();
  await rememberShoot(grant, offlineRevision(grant.shootId), signal);
  expect(await restoreOfflineShoot(card.id, card.userId)).toEqual(card);
  expect(await restoreOfflineShoot(card.id, "someone else")).toBeUndefined();
  expect(await restoreOfflineShoot("another shoot", card.userId)).toBeUndefined();
  const clock = jest.spyOn(Date, "now").mockReturnValue(Date.parse(grant.expires));
  expect(offlineGrant()).toBeNull();
  clock.mockRestore();
});

it.each([undefined, card.id])("prevents saving a delayed shortcut after revocation for %s", async (id) => {
  let release!: () => void;
  request.mockImplementationOnce(async (_name, run) => {
    await new Promise<void>(resolve => { release = resolve; });
    return run();
  });
  const pending = rememberShoot(grant, offlineRevision(grant.shootId), signal);
  forgetOfflineShoot(id);
  release();
  await expect(pending).rejects.toThrow(/Sign in again/);
  expect(offlineGrant()).toBeNull();
  expect(await restoreOfflineShoot(card.id, card.userId)).toBeUndefined();
});

it("never clears queued work on completion and only revokes the matching grant", async () => {
  await rememberShoot(grant, offlineRevision(grant.shootId), signal);
  await clearFinishedShoot("another");
  expect(offlineGrant()).toMatchObject(grant);
  await saveLocalScore({ shootId: card.id, userId: card.userId, participantId: shoot.participants[0].id, roundNumber: 1, score: 0 });
  await clearFinishedShoot(card.id);
  expect(offlineGrant()).toBeNull();
  expect(await localDb.pendingScores.count()).toBe(1);
  expect(await localDb.shoots.get(card.id)).toBeDefined();
  await localDb.pendingScores.clear();
  await clearFinishedShoot(card.id);
  expect(await localDb.shoots.get(card.id)).toBeUndefined();
});
