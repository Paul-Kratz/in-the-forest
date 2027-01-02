import "fake-indexeddb/auto";
import { deserialize, serialize } from "node:v8";
import { act, renderHook, waitFor } from "@testing-library/react";
import { localDb } from "./storage";
import { saveLocalScore, saveLocalShoot } from "./scoreQueue";
import { createTestShootData } from "@/testFixtures/shoot";
import { useScoreSync } from "./useScoreSync";
import * as syncNextScoreModule from "./syncNextScore";
import { queryClient } from "@/lib/queryClient";

const shoot = createTestShootData();
const userId = shoot.createdBy;
const fetchMock = jest.fn();
const originalFetch = global.fetch;

beforeAll(() => {
  // JSDOM lacks structuredClone, which fake-indexeddb uses for stored values.
  global.structuredClone ??= (value) => deserialize(serialize(value));
  global.fetch = fetchMock;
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

it("retries the same request on reconnect and consumes only a valid receipt", async () => {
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

it("keeps scoring available when a redirect ends in a temporary outage", async () => {
  fetchMock.mockResolvedValueOnce({ status: 503, redirected: true });
  const { result } = renderHook(() => useScoreSync(shoot.id, userId));
  await waitFor(() => expect(result.current.offline).toBe(true));
  expect(result.current.syncNow).toBeDefined();
  expect(await localDb.pendingScores.count()).toBe(1);
});

it.each([401, 403, 404, 409, 200])("retains the queue and stops on HTTP %i without a valid receipt", async status => {
  const invalidate = jest.spyOn(queryClient, "invalidateQueries");
  fetchMock.mockResolvedValue(new Response("{}", { status }));
  const { result } = renderHook(() => useScoreSync(shoot.id, userId));
  await waitFor(() => expect(result.current.error).toBeTruthy());
  expect(result.current.denied).toBe([401, 403, 404].includes(status));
  expect(result.current.syncNow).toBeUndefined();
  act(() => { window.dispatchEvent(new Event("online")); });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(await localDb.pendingScores.count()).toBe(1);
  expect((await localDb.shoots.get(shoot.id))?.shoot.__v).toBe(0);
  expect(invalidate).not.toHaveBeenCalled();
  invalidate.mockRestore();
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

it("keeps edits on the device when a shoot has finished", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ ...shoot, completed: true }, { headers: { "X-Score-Sync": "1" } }));
  const { result } = renderHook(() => useScoreSync(shoot.id, userId, "background"));
  await waitFor(() => expect(result.current.error).toMatch(/finished/));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(await localDb.pendingScores.count()).toBe(1);
});

it("keeps restored scores on the device when reconnecting as a participant", async () => {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(shoot)));
  const { result } = renderHook(() => useScoreSync(shoot.id, userId, "restored"));
  await waitFor(() => expect(result.current.denied).toBe(true));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(await localDb.pendingScores.count()).toBe(1);
});

it("wakes another sync when a score is saved during the final empty queue read", async () => {
  await localDb.pendingScores.clear();
  let finishEmptyRead!: (value: boolean) => void;
  const emptyRead = new Promise<boolean>(resolve => { finishEmptyRead = resolve; });
  const invalidate = jest.spyOn(queryClient, "invalidateQueries");
  const syncNext = jest.spyOn(syncNextScoreModule, "syncNextScore")
    .mockResolvedValueOnce(true)
    .mockImplementationOnce(async () => emptyRead);
  fetchMock.mockImplementation(async (_url, init) => new Response(JSON.stringify({
    mutationId: JSON.parse(init.body).mutationId,
    version: 1,
  })));

  const { result } = renderHook(() => useScoreSync(shoot.id, userId));
  await waitFor(() => expect(syncNext).toHaveBeenCalledTimes(2));
  await saveLocalScore({
    shootId: shoot.id, userId, participantId: shoot.participants[0].id, roundNumber: 1, score: 0,
  });
  act(() => { result.current.syncNow?.(); });
  finishEmptyRead(false);

  await waitFor(async () => expect(await localDb.pendingScores.count()).toBe(0));
  expect(syncNext).toHaveBeenCalledTimes(4);
  expect(invalidate).toHaveBeenCalledTimes(1);
  invalidate.mockRestore();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  syncNext.mockRestore();
});

it("retries the same edit when leaving Setup during a send", async () => {
  let finish!: (response: Response) => void;
  const delayed = new Promise<Response>(resolve => { finish = resolve; });
  fetchMock.mockResolvedValueOnce(Response.json(shoot, { headers: { "X-Score-Sync": "1" } }))
    .mockReturnValueOnce(delayed)
    .mockImplementation(sendReceipt);
  const setup = renderHook(() => useScoreSync(shoot.id, userId, "background"));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  const [url, original] = fetchMock.mock.calls[1];
  setup.unmount();
  expect(original.signal.aborted).toBe(true);
  finish(await sendReceipt(url, original));

  const scorer = renderHook(() => useScoreSync(shoot.id, userId));
  await waitFor(async () => expect(await localDb.pendingScores.count()).toBe(0));
  expect(fetchMock.mock.calls[2][1].body).toBe(original.body);
  expect(scorer.result.current.error).toBeUndefined();
  expect((await localDb.shoots.get(shoot.id))?.shoot.__v).toBe(1);
});

async function sendReceipt(_url: string, init: { body: string }) {
  const { mutationId, expectedVersion } = JSON.parse(init.body);
  return Response.json({ mutationId, version: expectedVersion + 1 });
}

it.each([200, 409])("refreshes history once when the second score returns %i", async status => {
  const invalidate = jest.spyOn(queryClient, "invalidateQueries").mockResolvedValue(undefined);
  await saveLocalScore({
    shootId: shoot.id, userId, participantId: shoot.participants[0].id, roundNumber: 2, score: 0,
  });
  fetchMock.mockImplementationOnce(sendReceipt);
  if (status === 409) fetchMock.mockResolvedValueOnce(new Response("{}", { status }));
  else fetchMock.mockImplementationOnce(sendReceipt);
  renderHook(() => useScoreSync(shoot.id, userId));

  await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(1));
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["participatedShoots"] });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(await localDb.pendingScores.count()).toBe(status === 409 ? 1 : 0);
  invalidate.mockRestore();
});
