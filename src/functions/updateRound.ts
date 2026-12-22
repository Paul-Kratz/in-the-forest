import { participants, scores, shoots } from "@/db/schema";
import { db } from "@/lib/db";
import { and, eq, exists } from "drizzle-orm";
import { lockOwnedShoot } from "./lockOwnedShoot";

const noMatch = { matchedCount: 0, modifiedCount: 0 };

export const updateRound = async ({
  participantId,
  shootId,
  userId,
  roundNumber,
  score,
}: {
  participantId: string;
  shootId: string;
  userId: string;
  roundNumber: number;
  score: number | null;
}) => {
  // Values outside the Postgres integer range cannot match a stored round.
  if (!Number.isInteger(roundNumber) || roundNumber < 1 || roundNumber > 2_147_483_647) {
    return noMatch;
  }

  return db.transaction(async (tx) => {
    const id = await lockOwnedShoot(tx, shootId, userId);
    if (!id) return noMatch;

    const membership = tx
      .select({ id: participants.id })
      .from(participants)
      .where(and(eq(participants.id, participantId.toLowerCase()), eq(participants.shootId, id)));

    const now = new Date();
    const [updated] = await tx
      .update(scores)
      .set({ score, scoredAt: score === null ? null : now })
      .where(and(
        eq(scores.participantId, participantId.toLowerCase()),
        eq(scores.roundNumber, roundNumber),
        exists(membership),
      ))
      .returning({ id: scores.id });

    if (!updated) return noMatch;

    await tx.update(shoots).set({ updatedAt: now }).where(eq(shoots.id, id));
    return { matchedCount: 1, modifiedCount: 1 };
  });
};
