import { isEditableCard, type localDb, type PendingScore } from "./storage";
import { firebaseEnabled } from "@/lib/runtimeConfig";
import { RetryLater } from "./scoreRequests";

export type ScoreRequest = Omit<PendingScore, "id" | "userId"> & {
  expectedVersion: number;
};
type Receipt = { mutationId: string; version: number };

export async function syncNextScore(
  db: typeof localDb,
  shootId: string,
  userId: string,
  send: (request: ScoreRequest) => Promise<Receipt>,
  signal?: AbortSignal,
) {
  const { shoots, pendingScores } = db;
  const key = shootId.toLowerCase();

  async function readHead() {
    // Equal shootId entries are ordered by their auto-incrementing primary key.
    const row = await pendingScores.where("shootId").equals(key).first();
    if (!row) return;

    const { id, userId: owner, ...edit } = row;
    const local = await shoots.get(key);
    if (id == null || owner !== userId || !isEditableCard(local, userId)) {
      throw new Error("No active shoot for this user.");
    }
    const version = local.shoot.__v;
    if (!Number.isSafeInteger(version) || version < 0 ||
        (edit.expectedVersion !== undefined && edit.expectedVersion !== version)) {
      throw new Error("Score version conflict.");
    }
    return { id, request: { ...edit, expectedVersion: version } };
  }

  // The card version only advances when we remove the confirmed edit.
  const prepared = await db.transaction("r", shoots, pendingScores, readHead);
  if (!prepared) return false;

  // Keep the network wait outside IndexedDB so scoring can continue.
  const { id, request } = prepared;
  signal?.throwIfAborted();
  if (request.firestore) {
    if (!firebaseEnabled) throw new Error("Firebase scoring is unavailable.");
    if (!navigator.onLine) throw new RetryLater();
    const { sendFirestoreScore } = await import("./firestoreScore").catch(() => { throw new RetryLater(); });
    await sendFirestoreScore(request, userId, signal);
  } else {
    const receipt = await send(request);
    if (receipt.mutationId !== request.mutationId || receipt.version !== request.expectedVersion + 1) {
      throw new Error("Unexpected score confirmation.");
    }
  }

  await db.transaction("rw", shoots, pendingScores, async () => {
    const head = await readHead();
    signal?.throwIfAborted();
    if (
      head?.id !== id ||
      head.request.mutationId !== request.mutationId ||
      head.request.expectedVersion !== request.expectedVersion
    ) {
      throw new Error("Pending score changed during sync.");
    }
    if (!request.firestore) await shoots.update(key, { "shoot.__v": request.expectedVersion + 1 });
    await pendingScores.delete(id);
  });
  return true;
}
