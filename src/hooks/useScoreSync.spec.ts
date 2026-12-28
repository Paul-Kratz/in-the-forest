import "fake-indexeddb/auto";
import { deserialize, serialize } from "node:v8";
import { act, renderHook, waitFor } from "@testing-library/react";
import { localDb } from "@/db/localDb";
import { saveLocalScore, saveLocalShoot } from "@/functions/localDb";
import { createTestShootData } from "@/testFixtures/shoot";
import { useScoreSync } from "./useScoreSync";

const shoot = createTestShootData();
const userId = shoot.createdBy;
const fetchMock = jest.fn();
const originalFetch = global.fetch;

beforeAll(() => {
  // JSDOM lacks structuredClone, which fake-indexeddb uses for stored values.
  global.structuredClone ??= (value) => deserialize(serialize(value));
  global.fetch = fetchMock;
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: { request: async (_key: string, _options: object, run: (lock: object) => unknown) => run({}) },
  });
});

beforeEach(async () => {
  fetchMock.mockReset();
  await localDb.pendingScores.clear();
  await localDb.shoots.clear();
  await saveLocalShoot({
    id: shoot.id, userId, shoot, syncVersion: 1,
    currentStation: 1, selectedParticipantId: null,
  });
  await saveLocalScore({
    shootId: shoot.id, userId, participantId: shoot.participants[0].id, roundNumber: 1, score: 0,
  });
});

afterAll(async () => {
  global.fetch = originalFetch;
  await localDb.delete();
});

it("retries the frozen request on reconnect and consumes only a valid receipt", async () => {
  fetchMock.mockRejectedValueOnce(new Error("Lost response"))
    .mockImplementationOnce(async (_url, init) => new Response(JSON.stringify({
      mutationId: JSON.parse(init.body).mutationId, version: 1,
    })));
  renderHook(() => useScoreSync(shoot.id, userId));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  act(() => { window.dispatchEvent(new Event("online")); });
  await waitFor(async () => expect(await localDb.pendingScores.count()).toBe(0));
  const [[url, first], [, retry]] = fetchMock.mock.calls;
  expect(url).toBe("/api/roundScore");
  expect(first.method).toBe("PATCH");
  expect(retry.body).toBe(first.body);
  expect(JSON.parse(first.body)).toMatchObject({ score: 0, expectedVersion: 0 });
  expect((await localDb.shoots.get(shoot.id))?.shoot.__v).toBe(1);
});

it.each([401, 403, 404, 409, 200])("retains the queue and stops on HTTP %i without a valid receipt", async status => {
  fetchMock.mockResolvedValue(new Response("{}", { status }));
  const { result } = renderHook(() => useScoreSync(shoot.id, userId));
  await waitFor(() => expect(result.current.error).toBeTruthy());
  expect(result.current.denied).toBe([401, 403, 404].includes(status));
  expect(result.current.syncNow).toBeUndefined();
  act(() => { window.dispatchEvent(new Event("online")); });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(await localDb.pendingScores.count()).toBe(1);
  expect((await localDb.shoots.get(shoot.id))?.shoot.__v).toBe(0);
});

it.each(["restored", "background"] as const)("verifies the owner before sending a %s edit", async mode => {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(shoot), { headers: { "X-Score-Sync": "1" } }))
    .mockImplementationOnce(async (_url, init) => new Response(JSON.stringify({
      mutationId: JSON.parse(init.body).mutationId, version: 1,
    })));
  renderHook(() => useScoreSync(shoot.id, userId, mode));
  await waitFor(async () => expect(await localDb.pendingScores.count()).toBe(0));
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([`/api/shoot/${shoot.id}`, "/api/roundScore"]);
});

it("keeps restored scores on the device when reconnecting as a participant", async () => {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(shoot)));
  const { result } = renderHook(() => useScoreSync(shoot.id, userId, "restored"));
  await waitFor(() => expect(result.current.denied).toBe(true));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(await localDb.pendingScores.count()).toBe(1);
});

it("quietly defers background work while the scorecard is open in another tab", async () => {
  const lock = jest.spyOn(navigator.locks, "request").mockImplementationOnce(async (_key, _options, run) => run!(null));
  const { result } = renderHook(() => useScoreSync(shoot.id, userId, "background"));
  await waitFor(() => expect(lock).toHaveBeenCalled());
  expect(result.current.error).toBeUndefined();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(await localDb.pendingScores.count()).toBe(1);
  lock.mockRestore();
});

it("cancels a waiting scorer when the page closes", () => {
  const lock = jest.spyOn(navigator.locks, "request").mockImplementationOnce((_key, options) =>
    new Promise((_, reject) => options.signal?.addEventListener("abort", () => reject(new Error("Cancelled")))),
  );
  const { result, unmount } = renderHook(() => useScoreSync(shoot.id, userId));
  expect(result.current.syncNow).toBeUndefined();
  const options = lock.mock.calls[0][1] as LockOptions;
  unmount();
  expect(options.signal?.aborted).toBe(true);
  expect(fetchMock).not.toHaveBeenCalled();
  lock.mockRestore();
});
