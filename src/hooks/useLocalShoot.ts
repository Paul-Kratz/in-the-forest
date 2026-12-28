import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";
import { localDb } from "@/db/localDb";
import { getLocalShoot, hasPendingScores, ScoreQueueError } from "@/functions/localDb";

export function useLocalShoot(shootId: string | undefined, userId: string, editable: boolean) {
  const [commit, setCommit] = useState(0);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<string>();

  // Read the score, selection and queue together, including after a lock handoff.
  const snapshot = useLiveQuery(async () => {
    if (!shootId) return;
    const { shoots, pendingScores } = localDb;
    return localDb.transaction("r", shoots, pendingScores, async () => {
      const local = await getLocalShoot(shootId, userId);
      if (!local) return null;
      return { local, pending: await hasPendingScores(shootId), commit, editable };
    }).catch(() => null);
  }, [shootId, userId, commit, editable]);

  // Dexie can still be displaying the previous archer just after a write commits.
  const busy = writing || (editable && snapshot != null &&
    (snapshot.commit !== commit || !snapshot.editable));

  async function save(write: () => Promise<void>, message: string) {
    if (busy || !editable || !snapshot) return false;
    setWriting(true);
    setError(undefined);
    try {
      await write();
      setCommit(n => n + 1);
      return true;
    } catch (e) {
      setError(e instanceof ScoreQueueError ? e.message : message);
      return false;
    } finally {
      setWriting(false);
    }
  }

  return { snapshot, busy, save, error };
}
