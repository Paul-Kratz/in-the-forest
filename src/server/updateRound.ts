import { shoots } from "@/db/schema";
import { db } from "@/db/client";
import { eq } from "drizzle-orm";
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

    const participant = shoot.participants.find(p => p.id === participantId.toLowerCase());
    const station = participant?.scores.find(s => s.roundNumber === roundNumber);
    if (!station) return null;

    const version = expectedVersion + 1;
    if (shoot.lastMutationId === mutationId) {
      return shoot.version === version ? { mutationId, version } : "conflict" as const;
    }
    if (shoot.version !== expectedVersion) return "conflict" as const;

    station.score = score;
    station.scoredAt = score === null ? null : new Date(createdAt).toISOString();
    await tx
      .update(shoots)
      .set({
        participants: shoot.participants,
        updatedAt: new Date(),
        version,
        lastMutationId: mutationId,
      })
      .where(eq(shoots.id, shoot.id));

    return { mutationId, version };
  });
};
