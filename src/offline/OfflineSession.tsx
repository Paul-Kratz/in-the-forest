"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { useSession } from "@/lib/clientSession";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { forgetOfflineShoot, offlineGrant } from "./offlineAccess";
import { localDb } from "./storage";
import { useScoreSync } from "./useScoreSync";
import { lockScorecards, useOfflineGrant, useScoringAccess } from "./useScoringAccess";

export function OfflineSession() {
  const { data: session, status, update } = useSession();
  const refreshPending = useRef(false);
  useEffect(() => {
    const saved = offlineGrant();
    if (!saved) return;
    if (location.pathname === "/login") lockScorecards();
    else if (session && session.user?.id !== saved.userId) forgetOfflineShoot();
  }, [session]);

  // Retry a lost session once, even if its request failed just after reconnecting.
  useEffect(() => {
    if (session) {
      refreshPending.current = true;
      return;
    }
    function reconnect() {
      refreshPending.current = status === "loading" || !navigator.onLine;
      if (!refreshPending.current) void update();
    }
    if (refreshPending.current) reconnect();
    window.addEventListener("online", reconnect);
    return () => window.removeEventListener("online", reconnect);
  }, [session, status, update]);

  const userId = session?.user?.id;
  return userId ? <PendingShoots key={userId} userId={userId} expires={session.expires} /> : null;
}

function PendingShoots({ userId, expires }: { userId: string; expires: string }) {
  const hasAccess = useScoringAccess(userId, expires);
  const path = usePathname().toLowerCase();
  const saved = useOfflineGrant();
  const ids = useLiveQuery(async () => {
    const edits = await localDb.pendingScores.where({ userId }).toArray().catch(() => []);
    return [...new Set(edits.map(edit => edit.shootId))];
  }, [userId], []);

  // The open scorecard already syncs its own edits.
  if (!hasAccess) return null;
  return ids.map(id => {
    if (path.startsWith(`/shoot/${id}/`) || (path === "/offline" && saved?.shootId === id)) return null;
    return <SyncShoot key={id} shootId={id} userId={userId} />;
  });
}

function SyncShoot({ shootId, userId }: { shootId: string; userId: string }) {
  useScoreSync(shootId, userId, "background");
  return null;
}
