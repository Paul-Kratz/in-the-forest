import { participants, scores, shoots } from "@/db/schema";
import { formatResponseArray } from "@/helpers/formatResponse";
import { db } from "@/lib/db";
import type { IShootChartData } from "@/models";
import { asc, eq } from "drizzle-orm";
import { toParticipant } from "./shootData";

export const getShootChartData = async (userId: string) => {
  const rows = await db
    .select({
      shoot: {
        id: shoots.id,
        clubId: shoots.clubId,
        createdAt: shoots.createdAt,
        completed: shoots.completed,
        totalStations: shoots.totalStations,
      },
      participant: participants,
      score: scores,
    })
    .from(shoots)
    .innerJoin(participants, eq(shoots.id, participants.shootId))
    .leftJoin(scores, eq(participants.id, scores.participantId))
    .where(eq(participants.userId, userId))
    .orderBy(
      asc(shoots.createdAt),
      asc(shoots.id),
      asc(participants.position),
      asc(scores.position),
    );

  const grouped = new Map<string, {
    shoot: (typeof rows)[number]["shoot"];
    participant: typeof participants.$inferSelect;
    scores: (typeof scores.$inferSelect)[];
  }>();

  for (const { shoot, participant, score } of rows) {
    let group = grouped.get(shoot.id);
    if (!group) {
      group = { shoot, participant, scores: [] };
      grouped.set(shoot.id, group);
    }

    if (score && participant.id === group.participant.id) {
      group.scores.push(score);
    }
  }

  return formatResponseArray<IShootChartData>(
    Array.from(grouped.values(), ({ shoot, participant, scores }) => ({
      ...shoot,
      participant: toParticipant(participant, participant.userId, scores),
    })),
  );
};
