import { localDb } from "@/db/localDb";
import { checkOtherShoots, getLocalShoot, ScoreQueueError, withShootLock } from "./localDb";

const key = "archery.offline";
const revocationKey = "archery.offlineRevoked";
const shootKey = (id: string) => `${revocationKey}:${id.toLowerCase()}`;

export function offlineRevision(shootId: string) {
  try {
    return [localStorage.getItem(revocationKey), localStorage.getItem(shootKey(shootId))].join(":");
  } catch {
    return null;
  }
}

type Grant = { shootId: string; userId: string; expires: string };

// Only the shortcut lives here. The card and pending edits stay together in IndexedDB.
export function offlineGrant(): Grant | null {
  try {
    const grant = JSON.parse(localStorage.getItem(key) ?? "null");
    return grant?.revision && grant.userId && grant.shootId && grant.revision === offlineRevision(grant.shootId) && Date.parse(grant.expires) > Date.now() ? grant : null;
  } catch {
    return null;
  }
}

export function forgetOfflineShoot(shootId?: string) {
  try {
    if (!shootId || offlineGrant()?.shootId === shootId.toLowerCase()) localStorage.removeItem(key);
    // Invalidate shortcuts that are still downloading the shell in any tab.
    localStorage.setItem(shootId ? shootKey(shootId) : revocationKey, crypto.randomUUID());
  } catch {
    // Browsers that block local storage cannot open an offline card.
  }
}

export async function rememberShoot(grant: Grant, revision: string | null, signal: AbortSignal) {
  const { shootId, userId } = grant;
  const save = async () => {
    const card = await getLocalShoot(shootId, userId);
    if (!card?.syncVersion || card.shoot.completed || card.shoot.createdBy !== userId ||
        !(Date.parse(grant.expires) > Date.now())) {
      throw new ScoreQueueError("Reopen the shoot online to enable offline scoring.");
    }
    await checkOtherShoots(shootId, userId);
    signal.throwIfAborted();
    if (!revision || revision !== offlineRevision(shootId)) throw new ScoreQueueError("Sign in again before enabling offline scoring.");
    localStorage.setItem(key, JSON.stringify({ ...grant, revision }));
  };

  // Don't move the offline shortcut away from a scorer still open in another tab.
  await navigator.locks.request(key, async () => {
    const previous = offlineGrant();
    if (previous && previous.shootId !== shootId) return withShootLock(previous.shootId, save);
    return save();
  });
}

export async function restoreOfflineShoot(shootId: string, userId: string) {
  const grant = offlineGrant();
  if (grant?.shootId !== shootId || grant.userId !== userId) return;
  const card = await getLocalShoot(shootId, userId);
  if (card?.syncVersion === 1 && card.shoot.createdBy === userId && !card.shoot.completed &&
      offlineGrant()?.shootId === shootId) return card;
}

export async function clearFinishedShoot(shootId: string) {
  const id = shootId.toLowerCase();
  forgetOfflineShoot(id);
  const { shoots, pendingScores } = localDb;
  await localDb.transaction("rw", shoots, pendingScores, async () => {
    if (!await pendingScores.get({ shootId: id })) await shoots.delete(id);
  });
}
