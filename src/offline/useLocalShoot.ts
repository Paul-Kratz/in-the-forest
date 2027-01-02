import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useRef, useState } from "react";
import { useGetShoot } from "@/hooks/queries";
import { useOfflineBackup } from "./useScoringAccess";
import { useScoreSync } from "./useScoreSync";
import { localDb, type LocalShoot } from "./storage";
import { getLocalShoot, hasLegacyScores, hasPendingScores, saveLocalScore, savePosition, ScoreQueueError } from "./scoreQueue";
import { firebaseEnabled } from "@/lib/runtimeConfig";

function useSavedCard(shootId: string | undefined, userId: string, editable: boolean) {
  const [commit, setCommit] = useState(0);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<string>();

  // Read the score, selection and queue together.
  const snapshot = useLiveQuery(async () => {
    if (!shootId) return;
    const { shoots, pendingScores } = localDb;
    return localDb.transaction("r", shoots, pendingScores, async () => {
      const local = await getLocalShoot(shootId, userId);
      if (!local) return null;
      return { local, pending: await hasPendingScores({ shootId }), legacy: await hasLegacyScores(shootId), commit };
    }).catch(() => null);
  }, [shootId, userId, commit]);

  // Wait for Dexie to display the new archer before accepting another score.
  const busy = writing || (snapshot != null && snapshot.commit !== commit);
  const ready = editable && !!snapshot && !busy;

  async function save(write: (id: string) => Promise<void>, message: string) {
    if (!ready || !shootId) return false;
    setWriting(true);
    setError(undefined);
    try {
      await write(shootId);
      setCommit(n => n + 1);
      return true;
    } catch (e) {
      setError(e instanceof ScoreQueueError ? e.message : message);
      return false;
    } finally {
      setWriting(false);
    }
  }

  return { snapshot, busy, ready, save, error };
}

type Position = Pick<LocalShoot, "currentStation" | "selectedParticipantId">;

export function useLocalShoot(
  shootId: string,
  userId: string,
  initialStation: number,
  resume?: boolean,
  sessionExpires?: string,
) {
  const query = useGetShoot(shootId, initialStation, userId);
  // Only a fresh response can open the local scorecard for editing.
  const card = query.isFetchedAfterMount && !query.isError ? query.data : undefined;
  const localId = card?.local?.id;
  let unavailable;
  if (card?.local && card.shoot.completed) {
    unavailable = "This shoot has already finished.";
  } else if (card?.local && !card.local.syncVersion) {
    unavailable = "Earlier scores couldn’t sync.";
  }

  const sync = useScoreSync(unavailable ? undefined : localId, userId, card?.offline ? "restored" : "scoring");
  const editable = !!sync.syncNow;
  const canReopen = useOfflineBackup(editable ? localId : undefined, userId, sessionExpires, card?.revision);
  const { snapshot, busy, ready, save, error } = useSavedCard(localId, userId, editable);
  const local = localId ? snapshot?.local : undefined;
  const shoot = local?.shoot ?? card?.shoot;
  const readOnly = !localId || !!unavailable || !!sync.error;

  // Read-only navigation stays in memory. Scorers resume from the saved position.
  const [preview, setPreview] = useState<Position>();
  const opening = !resume && snapshot?.commit === 0 && initialStation !== local?.currentStation;
  const position = readOnly && preview ? preview : opening ? undefined : local;
  const currentStation = position?.currentStation ?? initialStation;
  const invalidStation = !Number.isSafeInteger(currentStation) || currentStation < 1 ||
    !!(shoot && currentStation > shoot.totalStations);
  const missingFormat = firebaseEnabled && !!local && !shoot?.scoringFormat;
  const canScore = ready && !opening && !readOnly && !snapshot?.legacy && !missingFormat;
  const canNavigate = readOnly ? !busy : ready && !opening;

  // A direct link overrides the saved station once the card is ready.
  useEffect(() => {
    if (!opening || !ready || invalidStation || error) return;
    void save(
      id => savePosition(id, userId, initialStation, null),
      "Couldn’t open this station. Reload to try again.",
    );
  }, [opening, ready, invalidStation, error, save, userId, initialStation]);

  const previousStation = useRef<number>(undefined);
  useEffect(() => {
    if (!shoot || invalidStation || busy || (localId && !local)) return;
    if (previousStation.current !== undefined && previousStation.current !== currentStation) {
      window.history.replaceState(null, "", `/shoot/${shootId}/${currentStation}`);
    }
    previousStation.current = currentStation;
  }, [shoot, shootId, localId, local, currentStation, invalidStation, busy]);

  function changePosition(station: number, participantId: string | null) {
    if (!canNavigate) return;
    if (readOnly) {
      setPreview({ currentStation: station, selectedParticipantId: participantId });
      return;
    }
    void save(
      id => savePosition(id, userId, station, participantId),
      "Couldn’t remember your position on this device.",
    );
  }

  async function setScore(participantId: string, score: number | null, arrowNumber?: number) {
    if (!canScore) return;
    const saved = await save(
      id => saveLocalScore({ shootId: id, userId, participantId, roundNumber: currentStation, score, arrowNumber }),
      "Couldn't save on this phone. Please try again.",
    );
    if (saved) sync.syncNow?.();
  }

  let status;
  if (shoot && !localId) {
    status = shoot.completed || shoot.createdBy !== userId
      ? "This scorecard is read-only."
      : "Scoring unavailable. This online copy may be missing unsynced scores.";
  } else if (snapshot?.legacy && !sync.error) {
    status = "Waiting for earlier scores to sync.";
  } else if (missingFormat) {
    status = "This scorecard is read-only because it has no scoring format.";
  } else if (sync.offline && !canReopen) {
    status = "Keep this page open while offline.";
  }

  return {
    shoot, currentStation, invalidStation, selectedParticipantId: position?.selectedParticipantId,
    setScore, changePosition, canScore, canNavigate,
    canFinish: canScore && !sync.offline && !snapshot?.pending,
    loading: query.isLoading || (!query.isFetchedAfterMount && query.isFetching) ||
      (!!localId && snapshot === undefined),
    refetch: query.refetch,
    isFetching: query.isFetching,
    denied: sync.denied,
    offline: sync.offline,
    status,
    warning: error || unavailable || sync.error ||
      (snapshot === null && "Couldn’t check your scores. Finish and exit are disabled."),
  };
}
