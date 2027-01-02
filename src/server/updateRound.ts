import type { ScoreEdit } from "@/models";
import { scoreStation } from "@/lib/scoreStats";
import { shoots } from "@/db/schema";
import { db } from "@/db/client";
import { eq } from "drizzle-orm";
import { lockOwnedShoot } from "./lockOwnedShoot";

export const updateRound = async ({
  participantId,
  shootId,
  userId,
  roundNumber,
  arrowNumber,
  score,
  mutationId,
  expectedVersion,
  createdAt,
}: ScoreEdit & {
  shootId: string;
  userId: string;
  mutationId: string;
  expectedVersion: number;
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

    const result = scoreStation(station, shoot.scoringFormat?.rules, score, arrowNumber);
    if (!result) return "invalid-arrow" as const;
    Object.assign(station, result);
    station.scoredAt = result.score === null ? null : new Date(createdAt).toISOString();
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
