import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { queryClient } from "@/lib/queryClient";
import { useDeleteShoot, useGetShoot, useUpdateScore, useUpdateShoot } from "./queries";

const shootId = "abcdef123456789012345678";
const participantId = "participant-1";

const initialShoot = {
  id: shootId,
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

const updatedShoot = {
  ...initialShoot,
  scoredCount: 1,
  participants: [
    {
      ...initialShoot.participants[0],
      scores: [{ roundNumber: 1, score: 20, scoredAt: "2026-01-01" }],
      totalScore: 20,
      scoredCount: 1,
    },
  ],
};

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);

describe("shoot queries", () => {
  beforeEach(() => {
    queryClient.clear();
    global.fetch = jest.fn(async (url) => {
      if (url === `/api/shoot/${shootId}`) {
        return new Response(JSON.stringify(initialShoot));
      }

      if (url === "/api/roundScore") {
        return new Response(JSON.stringify(updatedShoot));
      }

      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;
  });

  it("loads saved notes on immediate resume without waiting for the cache to expire", async () => {
    queryClient.setQueryData(["shoot", shootId], initialShoot);
    queryClient.setQueryData(["participatedShoots"], [initialShoot]);
    const saved = { ...initialShoot, notes: "Ridge loop" };
    global.fetch = jest.fn()
      .mockResolvedValueOnce(new Response("{}"))
      .mockResolvedValueOnce(new Response(JSON.stringify(saved)));
    const { result } = renderHook(() => useUpdateShoot(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ shootId, notes: saved.notes, completed: false });
    });
    const resumed = renderHook(() => useGetShoot(shootId), { wrapper });
    await waitFor(() => expect(resumed.result.current.data).toEqual(saved));
    expect(queryClient.getQueryState(["participatedShoots"])?.isInvalidated).toBe(true);
  });

  it("shares the scorecard cache across uppercase and lowercase links", () => {
    queryClient.setQueryData(["shoot", shootId], initialShoot);
    const { result } = renderHook(() => useGetShoot(shootId.toUpperCase()), { wrapper });
    expect(result.current.data).toEqual(initialShoot);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["exit", 200], ["exit", 400], ["delete", 200], ["delete", 400],
  ] as const)("ignores an older score response after %s (HTTP %i)", async (action, status) => {
    const key = ["shoot", shootId];
    queryClient.setQueryData(key, initialShoot);
    let respond!: (response: Response) => void;
    const delayed = new Promise<Response>((resolve) => { respond = resolve; });
    global.fetch = jest.fn().mockReturnValueOnce(delayed).mockResolvedValueOnce(new Response("{}"));
    const { result } = renderHook(() => ({
      score: useUpdateScore(), save: useUpdateShoot(), remove: useDeleteShoot(),
    }), { wrapper });
    let pending!: Promise<unknown>;
    act(() => {
      pending = result.current.score.mutateAsync({
        shootId: shootId.toUpperCase(), participantId, roundNumber: 1, score: 20,
      });
    });
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    expect(queryClient.getQueryData(key)).toMatchObject({ scoredCount: 1 });
    const resumed = { ...initialShoot, notes: "New notes" };
    await act(async () => {
      if (action === "exit") {
        await result.current.save.mutateAsync({ shootId, notes: resumed.notes });
        queryClient.setQueryData(key, resumed);
      } else {
        await result.current.remove.mutateAsync(shootId);
      }
      respond(new Response(JSON.stringify(updatedShoot), { status }));
      if (status === 400) await expect(pending).rejects.toThrow("Error updating round score");
      else await pending;
    });
    expect(queryClient.getQueryData(key)).toEqual(action === "exit" ? resumed : undefined);
    if (action === "exit") {
      expect(queryClient.getQueryState(key)?.isInvalidated).toBe(status === 200);
    }
  });

  it("uses the score update response instead of refetching the shoot", async () => {
    const { result, unmount } = renderHook(
      () => ({
        shoot: useGetShoot(shootId),
        updateScore: useUpdateScore(),
      }),
      { wrapper },
    );

    await waitFor(() =>
      expect(result.current.shoot.data).toEqual(initialShoot),
    );

    await act(async () => {
      await result.current.updateScore.mutateAsync({
        shootId,
        participantId,
        roundNumber: 1,
        score: 20,
      });
    });

    await waitFor(() =>
      expect(queryClient.getQueryData(["shoot", shootId])).toEqual(
        updatedShoot,
      ),
    );

    unmount();

    const remounted = renderHook(() => useGetShoot(shootId), { wrapper });

    await waitFor(() =>
      expect(remounted.result.current.data).toEqual(updatedShoot),
    );

    const shootFetches = (global.fetch as jest.Mock).mock.calls.filter(
      ([url]) => url === `/api/shoot/${shootId}`,
    );

    expect(shootFetches).toHaveLength(1);
  });
});
