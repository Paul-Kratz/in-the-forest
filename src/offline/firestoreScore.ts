import { firebaseDemo } from "@/lib/runtimeConfig";
import { connectFirestoreEmulator, doc, getFirestore, runTransaction } from "firebase/firestore";
import { auth } from "@/lib/firebaseLogin";
import type { CardScore } from "@/server/firebase/card";
import { AccessDenied, RetryLater } from "./scoreRequests";
import { ScoreQueueError } from "./scoreQueue";
import type { ScoreRequest } from "./syncNextScore";

const db = getFirestore(auth.app);
if (firebaseDemo) connectFirestoreEmulator(db, "127.0.0.1", 8080);

function matches(row: CardScore | undefined, expected: CardScore) {
  return row?.participantId === expected.participantId && row.roundNumber === expected.roundNumber &&
    row.score === expected.score && row.scoredAt === expected.scoredAt &&
    JSON.stringify(row.arrows) === JSON.stringify(expected.arrows);
}

// IndexedDB keeps the draft offline. Only the server transaction can confirm it.
export async function sendFirestoreScore(request: ScoreRequest, userId: string, signal?: AbortSignal) {
  const { id, before, after } = request.firestore!;
  await auth.authStateReady();
  if (auth.currentUser?.uid !== userId) throw new AccessDenied();
  const ref = doc(db, "shoots", request.shootId);
  try {
    await runTransaction(db, async tx => {
      const card = (await tx.get(ref)).data();
      signal?.throwIfAborted();
      if (!card || card.createdBy !== userId || auth.currentUser?.uid !== userId) throw new AccessDenied();
      if (card.completed || card.__v !== request.expectedVersion) throw new ScoreQueueError("The online shoot has changed.");
      const row = card.scores[id];
      if (matches(row, after)) return; // A previous attempt may have lost its reply.
      if (!matches(row, before)) throw new ScoreQueueError("The online score has changed.");
      tx.update(ref, { ["scores." + id]: after, changedScoreId: id });
    });
  } catch (error) {
    if (error instanceof ScoreQueueError || signal?.aborted) throw error;
    const code = (error as { code?: string }).code;
    if (code === "permission-denied" || code === "unauthenticated") throw new AccessDenied();
    throw new RetryLater();
  }
}
