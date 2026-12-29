import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { getLocalShoot, hasPendingScores, saveLocalShoot, ScoreQueueError, withShootLock } from "@/offline/scoreQueue";
import { forgetOfflineShoot, offlineRevision } from "@/offline/offlineAccess";
import { queryClient } from "@/lib/queryClient";
import { useDeleteShoot, useGetShoot, useUpdateShoot } from "./queries";

jest.mock("@/offline/scoreQueue", () => ({
  ...jest.requireActual("@/offline/scoreQueue"),
  getLocalShoot: jest.fn(),
  saveLocalShoot: jest.fn(),
  hasPendingScores: jest.fn().mockResolvedValue(false),
  withShootLock: jest.fn(async (_shootId, run) => run()),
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

  it("keeps pending scores available for review if another device finished", async () => {
    const shoot = { ...initialShoot, completed: true };
    const local = { id: shootId, userId, shoot: initialShoot } as Awaited<ReturnType<typeof getLocalShoot>>;
    jest.mocked(hasPendingScores).mockResolvedValueOnce(true);
    jest.mocked(getLocalShoot).mockResolvedValueOnce(local);
    jest.mocked(global.fetch).mockResolvedValueOnce(new Response(JSON.stringify(shoot), { headers: { "X-Score-Sync": "1" } }));
    const { result } = renderHook(() => useGetShoot(shootId, 1, userId), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ shoot, local }));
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

  it("holds the shoot lock through deletion and reports a version conflict", async () => {
    jest.mocked(withShootLock).mockClear();
    jest.mocked(global.fetch).mockResolvedValueOnce(new Response("{}", { status: 409 }));
    const { result } = renderHook(() => useDeleteShoot(), { wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync({ shootId, expectedVersion: 4 })).rejects.toThrow(/reload/i);
    });
    expect(withShootLock).toHaveBeenCalledWith(shootId, expect.any(Function));
    expect(global.fetch).toHaveBeenCalledWith(`/api/shoot?shootId=${shootId}&expectedVersion=4`, expect.objectContaining({ method: "DELETE" }));
  });

});
