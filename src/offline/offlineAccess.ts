import { isEditableCard, localDb } from "./storage";
import { getLocalShoot, ScoreQueueError } from "./scoreQueue";

import { firebaseDemo } from "@/lib/runtimeConfig";

const key = firebaseDemo ? "archery.demo.offline" : "archery.offline";
const revocationKey = key + "Revoked";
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
    // Invalidate shortcuts that are still downloading the shell.
    localStorage.setItem(shootId ? shootKey(shootId) : revocationKey, crypto.randomUUID());
  } catch {
    // Browsers that block local storage cannot open an offline card.
  }
}

export async function rememberShoot(grant: Grant, revision: string | null, signal: AbortSignal) {
  const { shootId, userId } = grant;
  const card = await getLocalShoot(shootId, userId);
  signal.throwIfAborted();
  if (!isEditableCard(card, userId) || !(Date.parse(grant.expires) > Date.now())) {
    throw new ScoreQueueError("Reopen the shoot online to enable offline scoring.");
  }
  if (!revision || revision !== offlineRevision(shootId)) throw new ScoreQueueError("Sign in again before enabling offline scoring.");
  localStorage.setItem(key, JSON.stringify({ ...grant, revision }));
}

export async function restoreOfflineShoot(shootId: string, userId: string) {
  const grant = offlineGrant();
  if (grant?.shootId !== shootId || grant.userId !== userId) return;
  const card = await getLocalShoot(shootId, userId);
  if (isEditableCard(card, userId) && offlineGrant()?.shootId === shootId) return card;
}

export async function clearFinishedShoot(shootId: string, userId?: string) {
  const id = shootId.toLowerCase();
  forgetOfflineShoot(id);
  const { shoots, pendingScores } = localDb;
  return localDb.transaction("rw", shoots, pendingScores, async () => {
    if (await pendingScores.get({ shootId: id })) {
      return userId ? getLocalShoot(id, userId) : undefined;
    }
    await shoots.delete(id);
  });
}
