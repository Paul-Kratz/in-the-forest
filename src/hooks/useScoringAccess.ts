"use client";

import { forgetOfflineShoot, offlineGrant, rememberShoot } from "@/functions/offlineAccess";
import { prepareOfflineShell } from "@/functions/offlineShell";
import { useSession } from "next-auth/react";
import { useEffect, useState, useSyncExternalStore } from "react";

// A separate channel also reaches a scorer in the tab initiating sign-out.
export function lockScorecards() {
  forgetOfflineShoot();
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel("archery-signout");
  channel.postMessage("signout");
  channel.close();
}

// This guard also runs on non-scoring pages after switching accounts.
export function OfflineSessionGuard() {
  const { data: session } = useSession();
  useEffect(() => {
    const saved = offlineGrant();
    if (saved && ((session && session.user?.id !== saved.userId) || location.pathname === "/login")) {
      lockScorecards();
    }
  }, [session]);
  return null;
}

export function useScoringAccess(userId: string, expires?: string) {
  const { data: session, status } = useSession();
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    const channel = typeof BroadcastChannel !== "undefined" && new BroadcastChannel("archery-signout");
    if (channel) channel.onmessage = () => setLocked(true);

    // Stay within the session that opened this page, even if a refresh fails.
    let timer: ReturnType<typeof setTimeout>;
    function checkExpiry() {
      if (!expires) return;
      const remaining = Date.parse(expires) - Date.now();
      if (remaining > 0) timer = setTimeout(checkExpiry, Math.min(remaining, 2_147_483_647));
      else setLocked(true);
    }
    checkExpiry();
    return () => {
      clearTimeout(timer);
      if (channel) channel.close();
    };
  }, [expires]);

  useEffect(() => {
    if (status !== "unauthenticated" || locked) return;
    // NextAuth also returns null on a network failure when the tab regains focus.
    const controller = new AbortController();
    const { signal } = controller;
    async function verify() {
      try {
        const response = await fetch("/api/auth/session", { cache: "no-store", signal });
        if (response.status === 401 || (response.ok && (await response.json())?.user?.id !== userId)) {
          forgetOfflineShoot();
          setLocked(true);
        }
      } catch {
        // Keep the already verified card available while offline.
      }
    }
    void verify();
    window.addEventListener("online", verify, { signal });
    return () => controller.abort();
  }, [locked, status, userId]);

  return !locked && (!session || session.user?.id === userId);
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener("archery-backup", onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener("archery-backup", onChange);
  };
}

export function useOfflineGrant(): ReturnType<typeof offlineGrant> | undefined {
  const snapshot = useSyncExternalStore(subscribe, () => JSON.stringify(offlineGrant()), () => undefined);
  return snapshot && JSON.parse(snapshot);
}

// Only a fresh owner response supplies a revision. Restoring a card never extends its session.
export function useOfflineBackup(shootId: string | undefined, userId: string, expires?: string, revision?: string | null) {
  const { data: session } = useSession();
  const owner = session?.user?.id === userId;
  const saved = useOfflineGrant();

  useEffect(() => {
    if (!owner || !shootId || !expires || !revision) return;
    const controller = new AbortController();
    const { signal } = controller;
    const prepare = async () => {
      try {
        await prepareOfflineShell();
        await rememberShoot({ shootId, userId, expires }, revision, signal);
        window.dispatchEvent(new Event("archery-backup"));
      } catch {
        window.addEventListener("online", prepare, { once: true, signal });
      }
    };
    void prepare();
    return () => controller.abort();
  }, [owner, shootId, userId, expires, revision]);

  return saved?.shootId === shootId && saved?.userId === userId;
}
