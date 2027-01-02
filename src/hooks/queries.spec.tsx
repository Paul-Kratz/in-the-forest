import "fake-indexeddb/auto";
import { serialize, deserialize } from "node:v8";
import { localDb } from "@/offline/storage";
import { createTestShootData } from "@/testFixtures/shoot";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { hasPendingScores, saveLocalShoot, ScoreQueueError } from "@/offline/scoreQueue";
import { clearFinishedShoot, forgetOfflineShoot, offlineRevision } from "@/offline/offlineAccess";
import { queryClient } from "@/lib/queryClient";
import { useDeleteAccount, useDeleteShoot, useGetShoot, useUpdateShoot } from "./queries";

jest.mock("@/offline/offlineAccess", () => ({
  ...jest.requireActual("@/offline/offlineAccess"),
  clearFinishedShoot: jest.fn(async () => undefined),
}));

jest.mock("@/offline/scoreQueue", () => ({
  ...jest.requireActual("@/offline/scoreQueue"),
  saveLocalShoot: jest.fn(),
  hasPendingScores: jest.fn().mockResolvedValue(false),
}));

const shootId = "abcdef123456789012345678";
const userId = "user-1";
const participantId = "participant-1";

const initialShoot = {
  id: shootId,
  __v: 0,
  createdBy: userId,
  completed: false,
  totalStations: 2,
  scoredCount: 0,
  totalScoreSlots: 2,
  participants: [
    {
      id: participantId,
      scores: [{ roundNumber: 1, score: null, scoredAt: null }],
      totalScore: 0,
      scoredCount: 0,
    },
  ],
};

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);

describe("shoot queries", () => {
  afterAll(() => localDb.delete());
  beforeEach(() => {
    queryClient.clear();
    jest.mocked(saveLocalShoot).mockReset().mockImplementation(async (card) => card);
    global.fetch = jest.fn(async (url) => {
      if (url === `/api/shoot/${shootId}`) {
        return new Response(JSON.stringify(initialShoot), { headers: { "X-Score-Sync": "1" } });
      }

      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;
  });

  it("keeps the original access revision when sign-out happens during the GET", async () => {
    const before = offlineRevision(shootId);
    jest.mocked(global.fetch).mockImplementationOnce(async () => {
      forgetOfflineShoot();
      return new Response(JSON.stringify(initialShoot), { headers: { "X-Score-Sync": "1" } });
    });
    const { result } = renderHook(() => useGetShoot(shootId, 1, userId), { wrapper });
    await waitFor(() => expect(result.current.data?.revision).toBe(before));
    expect(offlineRevision(shootId)).not.toBe(before);
  });

  it.each([0, 7])("saves the owner's active shoot at the current station with version %i", async (version) => {
    const shoot = { ...initialShoot, __v: version };
    jest.mocked(global.fetch).mockResolvedValueOnce(new Response(JSON.stringify(shoot), { headers: { "X-Score-Sync": "1" } }));
    const { result } = renderHook(() => useGetShoot(shootId, 2, userId), { wrapper });

    await waitFor(() => expect(result.current.data?.shoot).toEqual(shoot));
    expect(saveLocalShoot).toHaveBeenCalledWith({
      id: shootId,
      userId,
      shoot,
      currentStation: 2,
      selectedParticipantId: null,
      syncVersion: 1,
    });
  });

  it("loads saved notes on immediate resume without waiting for the cache to expire", async () => {
    queryClient.setQueryData(["shoot", shootId, userId], { shoot: initialShoot, local: null });
    queryClient.setQueryData(["participatedShoots"], [initialShoot]);
    const saved = { ...initialShoot, notes: "Ridge loop" };
    global.fetch = jest.fn()
      .mockResolvedValueOnce(new Response("{}"))
      .mockResolvedValueOnce(new Response(JSON.stringify(saved)));
    const { result } = renderHook(() => useUpdateShoot(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ shootId, expectedVersion: saved.__v, notes: saved.notes, completed: false });
    });
    expect(queryClient.getQueryData(["shoot", shootId, userId])).toBeUndefined();
    const resumed = renderHook(() => useGetShoot(shootId, 1, userId), { wrapper });
    await waitFor(() => expect(resumed.result.current.data?.shoot).toEqual(saved));
    expect(queryClient.getQueryState(["participatedShoots"])?.isInvalidated).toBe(true);
  });

  it("retries a failed open on reconnect without refreshing an open scorecard", async () => {
    jest.mocked(global.fetch).mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useGetShoot(shootId, 1, userId), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    const reconnect = () => act(async () => {
      window.dispatchEvent(new Event("offline"));
      window.dispatchEvent(new Event("online"));
    });
    await reconnect();
    await waitFor(() => expect(result.current.data?.local).toBeDefined());
    await reconnect();
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it("retries once if a network failure arrives just after reconnecting", async () => {
    let fail!: (error: Error) => void;
    jest.mocked(global.fetch).mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    const { result } = renderHook(() => useGetShoot(shootId, 1, userId), { wrapper });
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
      window.dispatchEvent(new Event("online"));
      fail(new TypeError("Failed to fetch"));
    });
    await waitFor(() => expect(result.current.data?.local).toBeDefined(), { timeout: 3000 });
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it("uses the committed local card when the GET is older than pending scores", async () => {
    jest.mocked(saveLocalShoot).mockImplementationOnce(async (card) => ({
      ...card, shoot: { ...card.shoot, scoredCount: 1 }, selectedParticipantId: participantId,
    }));
    const { result } = renderHook(() => useGetShoot(shootId, 1, userId), { wrapper });

    await waitFor(() => expect(result.current.data?.shoot.scoredCount).toBe(1));
    expect(result.current.data?.local?.selectedParticipantId).toBe(participantId);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it("canonicalises the shoot key and rechecks access on remount even with cached data", async () => {
    const first = renderHook(() => useGetShoot(shootId.toUpperCase(), 1, userId), { wrapper });
    await waitFor(() => expect(first.result.current.data?.local).toBeDefined());
    expect(queryClient.getQueryData(["shoot", shootId, userId])).toEqual(first.result.current.data);
    first.unmount();

    jest.mocked(global.fetch).mockResolvedValueOnce(new Response("{}", { status: 403 }));
    const reopened = renderHook(() => useGetShoot(shootId, 1, userId), { wrapper });
    expect(reopened.result.current.isFetchedAfterMount).toBe(false);
    await waitFor(() => expect(reopened.result.current.isError).toBe(true));
    expect(saveLocalShoot).toHaveBeenCalledTimes(1);
  });

  it.each([{ ...initialShoot, completed: true }, { ...initialShoot, createdBy: "other" }])(
    "opens a completed or non-owned card read-only", async (shoot) => {
      jest.mocked(global.fetch).mockResolvedValueOnce(new Response(JSON.stringify(shoot)));
      const { result } = renderHook(() => useGetShoot(shootId, 1, userId), { wrapper });
      await waitFor(() => expect(result.current.data).toEqual({ shoot, local: null }));
      expect(saveLocalShoot).not.toHaveBeenCalled();
    },
  );

  it("keeps local scores when the server reports a finished shoot", async () => {
    const shoot = { ...initialShoot, completed: true };
    const local = { id: shootId, userId, shoot: initialShoot } as Awaited<ReturnType<typeof clearFinishedShoot>>;
    jest.mocked(clearFinishedShoot).mockResolvedValueOnce(local);
    jest.mocked(global.fetch).mockResolvedValueOnce(new Response(JSON.stringify(shoot), { headers: { "X-Score-Sync": "1" } }));
    const { result } = renderHook(() => useGetShoot(shootId, 1, userId), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ shoot, local }));
    expect(clearFinishedShoot).toHaveBeenCalledWith(shootId, userId);
    expect(saveLocalShoot).not.toHaveBeenCalled();
  });

  it("keeps the online card read-only if local storage fails", async () => {
    jest.mocked(saveLocalShoot).mockRejectedValueOnce(new Error("Storage unavailable"));
    const { result } = renderHook(() => useGetShoot(shootId, 1, userId), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ shoot: initialShoot, local: null }));
  });

  it.each([null, "0", "true"]) ("does not activate local scoring without exact sync header %s", async (header) => {
    const headers = header === null ? undefined : { "X-Score-Sync": header };
    jest.mocked(global.fetch).mockResolvedValueOnce(new Response(JSON.stringify(initialShoot), { headers }));
    const { result } = renderHook(() => useGetShoot(shootId, 1, userId), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ shoot: initialShoot, local: null }));
    expect(saveLocalShoot).not.toHaveBeenCalled();
  });

  it.each([true, false])("blocks a server save when scores are pending, completed=%s", async (completed) => {
    jest.mocked(hasPendingScores).mockResolvedValueOnce(true);
    const { result } = renderHook(() => useUpdateShoot(), { wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync({ shootId, expectedVersion: 0, completed })).rejects.toThrow(/pending/i);
    });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it.each(["pending", "unavailable"])("prevents deletion when the queue is %s", async (state) => {
    if (state === "pending") jest.mocked(hasPendingScores).mockResolvedValueOnce(true);
    else jest.mocked(hasPendingScores).mockRejectedValueOnce(new Error("Storage unavailable"));
    const { result } = renderHook(() => useDeleteShoot(), { wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync({ shootId, expectedVersion: 0 })).rejects.toThrow(
        state === "pending" ? /pending scores/i : /check.*scores/i,
      );
    });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it.each(["shoot", "account"])("blocks %s deletion started in the same turn as a local save", async target => {
    global.structuredClone ??= value => deserialize(serialize(value));
    const queue = jest.requireActual<typeof import("@/offline/scoreQueue")>("@/offline/scoreQueue");
    const shoot = createTestShootData({ id: shootId, createdBy: userId });
    await localDb.shoots.put({ id: shootId, userId, shoot, currentStation: 1, selectedParticipantId: null, syncVersion: 1 });
    jest.mocked(hasPendingScores).mockImplementationOnce(queue.hasPendingScores);
    const { result } = renderHook(() => ({ shoot: useDeleteShoot(), account: useDeleteAccount() }), { wrapper });
    await act(async () => {
      const write = queue.saveLocalScore({ shootId, userId, roundNumber: 1, participantId: shoot.participants[0].id, score: 0 });
      const deletion = target === "account"
        ? result.current.account.mutateAsync(userId)
        : result.current.shoot.mutateAsync({ shootId, expectedVersion: 0 });
      await expect(deletion).rejects.toBeInstanceOf(ScoreQueueError);
      await write;
    });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(await localDb.pendingScores.toArray()).toMatchObject([{ shootId, userId, score: 0 }]);
    await localDb.pendingScores.clear();
    await localDb.shoots.clear();
  });

  it("does not delete an account when saved scores cannot be checked", async () => {
    jest.mocked(hasPendingScores).mockRejectedValueOnce(new Error("Storage unavailable"));
    const { result } = renderHook(() => useDeleteAccount(), { wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync(userId)).rejects.toThrow(/check.*scores/i);
    });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("requires a fresh read when navigating back during a slow delete", async () => {
    let finish!: (response: Response) => void;
    jest.mocked(global.fetch).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const deletion = renderHook(() => useDeleteShoot(), { wrapper });
    const pending = deletion.result.current.mutateAsync({ shootId, expectedVersion: 0 });
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    deletion.unmount();
    const card = renderHook(() => useGetShoot(shootId, 1, userId), { wrapper });
    await waitFor(() => expect(card.result.current.isError).toBe(true));
    expect(saveLocalShoot).not.toHaveBeenCalled();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    card.unmount();
    finish(new Response("{}"));
    await pending;
    jest.mocked(global.fetch).mockResolvedValueOnce(new Response("{}", { status: 404 }));
    const reopened = renderHook(() => useGetShoot(shootId, 1, userId), { wrapper });
    await waitFor(() => expect(reopened.result.current.isError).toBe(true));
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(saveLocalShoot).not.toHaveBeenCalled();
  });

  it("allows deletion after confirming the queue is empty", async () => {
    jest.mocked(global.fetch).mockResolvedValueOnce(new Response("{}"));
    const { result } = renderHook(() => useDeleteShoot(), { wrapper });
    await act(async () => { await result.current.mutateAsync({ shootId, expectedVersion: 0 }); });
    expect(global.fetch).toHaveBeenCalledWith(
      `/api/shoot?shootId=${shootId}&expectedVersion=0`, expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("includes the expected version when saving and reports a conflict as actionable", async () => {
    jest.mocked(global.fetch).mockResolvedValueOnce(new Response("{}", { status: 409 }));
    const { result } = renderHook(() => useUpdateShoot(), { wrapper });
    let error: unknown;
    await act(async () => {
      error = await result.current.mutateAsync({ shootId, expectedVersion: 7, completed: true }).catch((caught) => caught);
    });
    expect(error).toBeInstanceOf(ScoreQueueError);
    expect(error).toHaveProperty("message", expect.stringMatching(/reload/i));
    expect(global.fetch).toHaveBeenCalledWith("/api/shoot", expect.objectContaining({
      method: "PATCH",
      body: JSON.stringify({ shootId, expectedVersion: 7, notes: undefined, completed: true }),
    }));
  });

  it("reports a version conflict when deleting a shoot", async () => {
    jest.mocked(global.fetch).mockResolvedValueOnce(new Response("{}", { status: 409 }));
    const { result } = renderHook(() => useDeleteShoot(), { wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync({ shootId, expectedVersion: 4 })).rejects.toThrow(/reload/i);
    });
    expect(global.fetch).toHaveBeenCalledWith(`/api/shoot?shootId=${shootId}&expectedVersion=4`, expect.objectContaining({ method: "DELETE" }));
  });

});
