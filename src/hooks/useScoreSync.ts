import { useEffect, useState } from "react";
import { localDb } from "@/db/localDb";
import { getLocalShoot, ScoringBusy, ScoreQueueError, withOwnerLock, withShootLock } from "@/functions/localDb";
import { syncNextScore, type ScoreRequest } from "@/functions/syncNextScore";
import { forgetOfflineShoot } from "@/functions/offlineAccess";
import { queryClient } from "@/lib/queryClient";

class RetryLater extends Error {}
class AccessDenied extends Error {}

async function scoreRequest(path: string, signal: AbortSignal, init?: RequestInit) {
  const response = await fetch(path, {
    cache: "no-store",
    ...init,
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  }).catch(() => { throw new RetryLater(); });

  if (response.status >= 500 || [408, 429].includes(response.status)) {
    throw new RetryLater();
  }
  if (response.redirected || [401, 403, 404].includes(response.status)) throw new AccessDenied();
  if (response.status === 409) {
    throw new ScoreQueueError("This shoot changed elsewhere. Review your scores on this device before continuing.");
  }
  if (!response.ok) throw new ScoreQueueError("Sync paused. Check your access and reopen this shoot.");
  return response;
}

async function sendScore(request: ScoreRequest, signal: AbortSignal) {
  const response = await scoreRequest("/api/roundScore", signal, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  return response.json().catch((error) => {
    if (error instanceof SyntaxError) throw error;
    throw new RetryLater();
  });
}

type SyncMode = "scoring" | "restored" | "background";
type SyncState = {
  syncNow?: () => void;
  error?: string;
  denied?: boolean;
  offline?: boolean;
  waiting?: boolean;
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
    let delay = 1000;
    let timer: ReturnType<typeof setTimeout>;

    const withLocks = (run: () => Promise<void>, wait?: AbortSignal) =>
      withOwnerLock(userId, () => withShootLock(id, run, wait), wait);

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
        const response = await scoreRequest(`/api/shoot/${id}`, signal);
        if (response.headers.get("X-Score-Sync") !== "1") throw new AccessDenied();
        const shoot = await response.json();
        if (shoot.createdBy !== userId || shoot.id !== id) throw new AccessDenied();
        if (shoot.completed) {
          forgetOfflineShoot(id);
          throw new ScoreQueueError("This shoot was finished elsewhere. Review your saved scores.");
        }
        verifyOwner = false;
      }
      while (!signal.aborted && await syncNextScore(localDb, id, userId, request => sendScore(request, signal))) {
        delay = 1000;
        void queryClient.invalidateQueries({ queryKey: ["participatedShoots"] });
      }
    }

    async function syncNow() {
      if (signal.aborted) return;
      requested = true;
      if (running) return;
      running = true;
      clearTimeout(timer);
      try {
        while (requested && !signal.aborted) {
          requested = false;
          if (background) await withLocks(drain);
          else await drain();
        }
        if (!signal.aborted) setState({ id, syncNow });
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof RetryLater) setState({ id, syncNow, offline: true });
        else if (!(background && error instanceof ScoringBusy)) return pause(error);
        timer = setTimeout(syncNow, delay);
        delay = Math.min(delay * 2, 30000);
      } finally {
        running = false;
      }
    }

    function start() {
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
    }

    // Only the open scorecard holds the locks between saves.
    if (background) start();
    else {
      let waiting = false;
      timer = setTimeout(() => {
        waiting = true;
        setState({ id, waiting: true });
      }, 500);
      void withLocks(async () => {
        clearTimeout(timer);
        if (waiting) {
          const card = await getLocalShoot(id, userId);
          if (!card?.syncVersion || card.shoot.completed || card.shoot.createdBy !== userId) throw new AccessDenied();
          verifyOwner = true;
        }
        start();
        if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve()));
      }, signal).catch(pause);
    }

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [shootId, userId, mode]);

  return state.id === shootId ? state : {};
}
