import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { useGetParticipatedShoots } from "./queries";
import { createTestShootData } from "@/testFixtures/shoot";
import Cookies from "js-cookie";
import { ACTIVE_SHOOT_COOKIE } from "@/constants";

jest.mock("@/functions/localDb", () => ({
  hasPendingScores: jest.fn().mockResolvedValue(false),
  withShootLock: jest.fn(async (_shootId, run) => run()),
}));

it("returns a recoverable error when no history data was loaded, then retries successfully", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const originalFetch = global.fetch;
  const fetchMock = jest.fn()
    .mockResolvedValueOnce({ ok: false })
    .mockResolvedValueOnce({ ok: true, json: async () => [createTestShootData()] });
  global.fetch = fetchMock;
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  try {
    const { result, unmount } = renderHook(() => useGetParticipatedShoots("user-1"), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.participatedShoots).toEqual([]);
    expect(result.current.trackedShoots).toEqual([]);
    await act(async () => { await result.current.refetch(); });
    await waitFor(() => expect(result.current.participatedShoots).toHaveLength(1));
    expect(result.current.isError).toBe(false);
    expect(result.current.trackedShoots).toHaveLength(1);
    unmount();
  } finally {
    global.fetch = originalFetch;
    client.clear();
  }
});

it.each([
  [true, "shoot-1"], [true, "SHOOT-1"], [true, "shoot-2"], [false, "shoot-1"],
] as const)("refreshes history and clears only a successfully deleted shoot (success=%s, active=%s)", async (success, activeId) => {
  const { queryClient } = await import("@/lib/queryClient");
  const { useDeleteShoot } = await import("./queries");
  queryClient.clear();
  const originalFetch = global.fetch;
  let shoots = [createTestShootData()];
  Cookies.set(ACTIVE_SHOOT_COOKIE, activeId);
  queryClient.setQueryData(["shoot", "shoot-1"], shoots[0]);
  const cachedCard = { shoot: shoots[0], local: null };
  queryClient.setQueryData(["shoot", "shoot-1", "user-1"], cachedCard);
  queryClient.setQueryData(["shoot", "shoot-2"], { id: "shoot-2" });
  const fetchMock = jest.fn(async (url: string, options?: RequestInit) => {
    if (options?.method === "DELETE") {
      expect(url).toBe(`/api/shoot?shootId=shoot-1&expectedVersion=${shoots[0].__v}`);
      if (success) shoots = [];
      return { ok: success };
    }
    expect(url).toBe("/api/shoot/participated");
    return { ok: true, json: async () => shoots };
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  try {
    const { result, unmount } = renderHook(() => ({
      history: useGetParticipatedShoots("user-1"),
      deletion: useDeleteShoot(),
    }), { wrapper });
    await waitFor(() => expect(result.current.history.trackedShoots).toHaveLength(1));
    await act(async () => {
      if (success) await result.current.deletion.mutateAsync({ shootId: "shoot-1", expectedVersion: shoots[0].__v });
      else await expect(result.current.deletion.mutateAsync({ shootId: "shoot-1", expectedVersion: shoots[0].__v })).rejects.toThrow("Error deleting shoot");
    });
    await waitFor(() => expect(result.current.history.trackedShoots).toHaveLength(success ? 0 : 1));
    expect(fetchMock).toHaveBeenCalledTimes(success ? 3 : 2);
    expect(Cookies.get(ACTIVE_SHOOT_COOKIE)).toBe(success && activeId.toLowerCase() === "shoot-1" ? undefined : activeId);
    expect(queryClient.getQueryData(["shoot", "shoot-1"])).toEqual(success ? undefined : shoots[0]);
    expect(queryClient.getQueryData(["shoot", "shoot-1", "user-1"])).toEqual(success ? undefined : cachedCard);
    expect(queryClient.getQueryData(["shoot", "shoot-2"])).toEqual({ id: "shoot-2" });
    unmount();
  } finally {
    Cookies.remove(ACTIVE_SHOOT_COOKIE);
    global.fetch = originalFetch;
    queryClient.clear();
  }
});
