import { useEffect, useState } from "react";
import { localDb } from "./storage";
import { ScoreQueueError } from "./scoreQueue";
import { syncNextScore } from "./syncNextScore";
import { forgetOfflineShoot } from "./offlineAccess";
import { queryClient } from "@/lib/queryClient";
import { firebaseEnabled } from "@/lib/runtimeConfig";
import { AccessDenied, fetchOwnedShoot, RetryLater, sendScore } from "./scoreRequests";

type SyncMode = "scoring" | "restored" | "background";
type SyncState = {
  syncNow?: () => void;
  error?: string;
  denied?: boolean;
  offline?: boolean;
};

export function useScoreSync(shootId: string | undefined, userId: string, mode: SyncMode = "scoring") {
  const [state, setState] = useState<SyncState & { id?: string }>({});

  useEffect(() => {
    if (!shootId) return;
    const id = shootId;
    const background = mode === "background";
    const controller = new AbortController();
    const { signal } = controller;
    let verifyOwner = mode !== "scoring" || !navigator.onLine;
    let running = false;
    let requested = false;
    let changed = false;
    let delay = 1000;
    let timer: ReturnType<typeof setTimeout>;

    function pause(error: unknown) {
      if (signal.aborted) return;
      clearTimeout(timer);
      const denied = error instanceof AccessDenied;
      if (denied) forgetOfflineShoot(id);
      setState({
        id, denied,
        error: error instanceof ScoreQueueError
          ? error.message
          : "Couldn’t confirm your scores. They’re still on this device.",
      });
      controller.abort();
    }

    async function drain() {
      if (signal.aborted) return;
      if (verifyOwner || background) {
        const shoot = await fetchOwnedShoot(id, userId, signal);
        if (!shoot) throw new AccessDenied();
        if (shoot.completed) {
          forgetOfflineShoot(id);
          throw new ScoreQueueError("This shoot has already finished.");
        }
        verifyOwner = false;
      }
      let replayed = false;
      while (!signal.aborted && await syncNextScore(localDb, id, userId, request => {
        replayed = true;
        return sendScore(request, signal);
      }, signal)) {
        changed = true;
        delay = 1000;
      }
      // Old phone copies can predate scoring formats. Refresh after their queue drains.
      if (firebaseEnabled && replayed && !background && !signal.aborted) {
        await queryClient.invalidateQueries({ queryKey: ["shoot", id] });
      }
    }

    async function syncNow() {
      if (signal.aborted) return;
      // A save can arrive while the final empty-queue read is in flight.
      requested = true;
      if (running) return;
      running = true;
      clearTimeout(timer);
      try {
        while (requested && !signal.aborted) {
          requested = false;
          await drain();
        }
        if (!signal.aborted) setState({ id, syncNow });
      } catch (error) {
        if (signal.aborted) return;
        if (!(error instanceof RetryLater)) return pause(error);
        setState({ id, syncNow, offline: true });
        timer = setTimeout(syncNow, delay);
        delay = Math.min(delay * 2, 30000);
      } finally {
        running = false;
        if (changed) void queryClient.invalidateQueries({ queryKey: ["participatedShoots"] });
        changed = false;
      }
    }

    queueMicrotask(() => {
      if (signal.aborted) return;
      setState({ id, syncNow, offline: verifyOwner });
      window.addEventListener("offline", () => {
        verifyOwner = true;
        setState({ id, syncNow, offline: true });
      }, { signal });
      window.addEventListener("online", syncNow, { signal });
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) void syncNow();
      }, { signal });
      void syncNow();
    });

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [shootId, userId, mode]);

  return state.id === shootId ? state : {};
}
