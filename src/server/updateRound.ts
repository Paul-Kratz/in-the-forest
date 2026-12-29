import { participants, scores, shoots } from "@/db/schema";
import { db } from "@/db/client";
import { and, eq } from "drizzle-orm";
import { lockOwnedShoot } from "./lockOwnedShoot";

export const updateRound = async ({
  participantId,
  shootId,
  userId,
  roundNumber,
  score,
  mutationId,
  expectedVersion,
  createdAt,
}: {
  participantId: string;
  shootId: string;
  userId: string;
  roundNumber: number;
  score: number | null;
  mutationId: string;
  expectedVersion: number;
  createdAt: number;
}) => {
  return db.transaction(async (tx) => {
    const shoot = await lockOwnedShoot(tx, shootId, userId);
    if (!shoot) return null;
    if (shoot.completed) return "conflict" as const;
    if (!Number.isInteger(roundNumber) || roundNumber < 1 || roundNumber > shoot.totalStations) {
      return null;
    }

    const [target] = await tx
      .select({ id: scores.id })
      .from(scores)
      .innerJoin(participants, eq(participants.id, scores.participantId))
      .where(and(
        eq(participants.id, participantId.toLowerCase()),
        eq(participants.shootId, shoot.id),
        eq(scores.roundNumber, roundNumber),
      ));
    if (!target) return null;

    const version = expectedVersion + 1;
    if (shoot.lastMutationId === mutationId) {
      return shoot.version === version ? { mutationId, version } : "conflict" as const;
    }
    if (shoot.version !== expectedVersion) return "conflict" as const;

    await tx
      .update(scores)
      .set({ score, scoredAt: score === null ? null : new Date(createdAt) })
      .where(eq(scores.id, target.id));
    await tx
      .update(shoots)
      .set({ updatedAt: new Date(), version, lastMutationId: mutationId })
      .where(eq(shoots.id, shoot.id));

    return { mutationId, version };
  });
};
