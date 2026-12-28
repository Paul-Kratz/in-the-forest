import { ACTIVE_SHOOT_COOKIE } from "@/constants";
import { getLocalShoot, hasPendingScores, saveLocalShoot, ScoreQueueError, withShootLock } from "@/functions/localDb";
import { clearFinishedShoot, forgetOfflineShoot, offlineRevision, restoreOfflineShoot } from "@/functions/offlineAccess";
import { queryClient } from "@/lib/queryClient";
import { IShootDenormalized, Shoot } from "@/models";
import { useMutation, useQuery } from "@tanstack/react-query";
import Cookies from "js-cookie";

const shootKey = (id: string) => ["shoot", id.toLowerCase()] as const;

export const useGetShoot = (
  shootId: string,
  currentStation: number,
  userId: string,
) => {
  return useQuery({
    queryKey: [...shootKey(shootId), userId],
    queryFn: async ({ signal }) => {
      const id = shootId.toLowerCase();
      // A sign-out during the request must also cancel offline access.
      const revision = offlineRevision(id);
      let response: Response;
      try {
        response = await fetch(`/api/shoot/${id}`, { signal, cache: "no-store" });
      } catch (error) {
        if (signal.aborted) throw error;
        const local = await restoreOfflineShoot(id, userId);
        if (!local) throw error;
        return { shoot: local.shoot, local, offline: true };
      }
      if (!response.ok || response.redirected) {
        if (response.redirected || [401, 403, 404].includes(response.status)) forgetOfflineShoot(id);
        throw new Error("Error retrieving shoot data");
      }

      const shoot = (await response.json()) as IShootDenormalized;

      if (shoot.createdBy !== userId || response.headers.get("X-Score-Sync") !== "1") {
        forgetOfflineShoot(id);
        return { shoot, local: null };
      }

      try {
        if (shoot.completed) {
          forgetOfflineShoot(id);
          // A different device may have finished while this one was offline.
          const local = await hasPendingScores(shoot.id) ? await getLocalShoot(shoot.id, userId) : null;
          if (!local) await clearFinishedShoot(id);
          return { shoot, local: local ?? null };
        }
        const local = await saveLocalShoot({
          id: shoot.id,
          userId,
          shoot,
          currentStation: Number.isSafeInteger(currentStation) && currentStation >= 1 &&
            currentStation <= shoot.totalStations ? currentStation : 1,
          selectedParticipantId: null,
          syncVersion: 1,
        });
        return { shoot: local.shoot, local, revision };
      } catch {
        // The online card can still be viewed, but edits require durable storage.
        return { shoot, local: null };
      }
    },
    enabled: !!shootId && !!userId,
    // Verify access on entry. Once open, the local card drives scoring.
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    networkMode: "always",
    retry: false,
  });
};

function clearShootCache(shootId: string) {
  // Neither PATCH nor DELETE returns a scorecard to replace the cached copy.
  queryClient.removeQueries({ queryKey: shootKey(shootId) });
  return queryClient.invalidateQueries({ queryKey: ["participatedShoots"] });
}

// Recheck at submit time, even if a dialog was opened before the last edit.
async function requireEmptyQueue(shootId: string) {
  const pending = await hasPendingScores(shootId).catch(() => {
    throw new ScoreQueueError("Couldn’t check for unsynced scores on this device. Please try again.");
  });
  if (pending) {
    throw new ScoreQueueError("This shoot has pending scores saved only on this device.");
  }
}

export const useUpdateShoot = () => {
  return useMutation({
    mutationFn: async ({
      shootId,
      expectedVersion,
      notes,
      completed,
    }: {
      shootId: string;
      expectedVersion: number;
      notes?: string;
      completed?: boolean;
    }) => {
      await requireEmptyQueue(shootId);
      const response = await fetch(`/api/shoot`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ shootId, expectedVersion, notes, completed }),
      });
      if (!response.ok) {
        if (response.status === 409) {
          throw new ScoreQueueError("This shoot changed on the server. Reload it before saving your changes.");
        }
        throw new Error("Error updating shoot data");
      }
      if (completed) await clearFinishedShoot(shootId).catch(() => {});
      await clearShootCache(shootId);
      return response;
    },
  });
};

export const useUpdateUsername = () => {
  return useMutation({
    mutationFn: async ({ name }: { name: string }) => {
      const response = await fetch(`/api/user`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name }),
      });
      if (!response.ok) {
        throw new Error("Error updating username");
      }
      queryClient.invalidateQueries({ queryKey: ["currentUser"] });
      return response;
    },
  });
};

export const useDeleteAccount = () => {
  return useMutation({
    mutationFn: async (userId: string) => {
      const response = await fetch("/api/user", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId }),
      });
      if (!response.ok) {
        throw new Error("Error deleting account");
      }
      return response;
    },
  });
};

export function useDeleteShoot() {
  return useMutation({
    mutationFn: async ({ shootId, expectedVersion }: { shootId: string; expectedVersion: number }) => {
      return await withShootLock(shootId, async () => {
        await requireEmptyQueue(shootId);
        const response = await fetch(`/api/shoot?shootId=${shootId}&expectedVersion=${expectedVersion}`, {
          method: "DELETE",
          headers: {
            "Content-Type": "application/json",
          },
        });
        if (!response.ok) {
          if (response.status === 409) {
            throw new ScoreQueueError("This shoot changed on the server. Reload it before deleting it.");
          }
          throw new Error("Error deleting shoot");
        }
        if (
          Cookies.get(ACTIVE_SHOOT_COOKIE)?.toLowerCase() ===
          shootId.toLowerCase()
        ) {
          Cookies.remove(ACTIVE_SHOOT_COOKIE);
        }
        await clearFinishedShoot(shootId).catch(() => {});
        await clearShootCache(shootId);
        return response;
      });
    },
  });
}

export function useGetParticipatedShoots(currentUserId: string | null) {
  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ["participatedShoots"],
    queryFn: async () => {
      const response = await fetch("/api/shoot/participated");
      if (!response.ok) {
        throw new Error("Error retrieving participated shoots");
      }
      return response.json();
    },
  });

  if (isLoading || !data) {
    return {
      participatedShoots: [],
      trackedShoots: [],
      isLoading,
      isError,
      refetch,
      isFetching,
    };
  }

  const shoots = (data as IShootDenormalized[]).map((shoot) =>
    Shoot.from(shoot, currentUserId ?? ""),
  );
  const participatedShoots = shoots.sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
  );

  const trackedShoots = participatedShoots.filter((shoot) =>
    currentUserId ? shoot.isCreatedBy(currentUserId) : false,
  );

  return {
    participatedShoots,
    trackedShoots,
    isLoading: false,
    isError,
    refetch,
    isFetching,
  };
}

export const useVerifyAccessCode = () => {
  return useMutation({
    mutationFn: async ({ accessCode }: { accessCode: string }) => {
      const response = await fetch(`/api/verifyAccessCode?code=${accessCode}`);
      if (!response.ok) {
        throw new Error("Invalid access code");
      }
      return response.json();
    },
  });
};
