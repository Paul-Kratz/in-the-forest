import { participants, scores, shoots, users } from "@/db/schema";
import { db } from "@/lib/db";
import { asc, desc, eq, type SQL } from "drizzle-orm";

type ParticipantRow = typeof participants.$inferSelect;
type ScoreRow = typeof scores.$inferSelect;
type ParticipantUser = string | { id: string; name: string | null } | null;

export function toParticipant<User extends ParticipantUser>(
  row: ParticipantRow,
  user: User,
  participantScores: ScoreRow[],
) {
  let totalScore = 0;
  let scoredCount = 0;
  const formattedScores = participantScores.map(({ id, roundNumber, score, scoredAt }) => {
    if (score !== null) {
      totalScore += score;
      scoredCount++;
    }

    return { id, roundNumber, score, scoredAt };
  });

  return {
    id: row.id,
    user,
    guestName: row.guestName,
    guestNameNormalized: row.guestNameNormalized,
    pegColor: row.pegColor,
    joinedAt: row.joinedAt,
    scores: formattedScores,
    totalScore,
    scoredCount,
  };
}

export function toShoot<User extends ParticipantUser>(
  { version, ...shoot }: typeof shoots.$inferSelect,
  shootParticipants: ReturnType<typeof toParticipant<User>>[],
) {
  let firstScoredAt: Date | null = null;
  let scoredCount = 0;

  for (const participant of shootParticipants) {
    scoredCount += participant.scoredCount;
    for (const { scoredAt } of participant.scores) {
      if (scoredAt && (!firstScoredAt || scoredAt < firstScoredAt)) {
        firstScoredAt = scoredAt;
      }
    }
  }

  return {
    ...shoot,
    __v: version,
    firstScoredAt,
    participantCount: shootParticipants.length,
    scoredCount,
    totalScoreSlots: shootParticipants.length * shoot.totalStations,
    participants: shootParticipants,
  };
}

export async function readShoots(condition: SQL) {
  const rows = await db
    .select({
      shoot: shoots,
      participant: participants,
      score: scores,
      user: { id: users.id, name: users.name },
    })
    .from(shoots)
    .leftJoin(participants, eq(shoots.id, participants.shootId))
    .leftJoin(scores, eq(participants.id, scores.participantId))
    .leftJoin(users, eq(participants.userId, users.id))
    .where(condition)
    .orderBy(
      desc(shoots.createdAt),
      desc(shoots.id),
      asc(participants.position),
      asc(scores.position),
    );

  const grouped = new Map<string, {
    shoot: typeof shoots.$inferSelect;
    participants: Map<string, {
      participant: ParticipantRow;
      user: { id: string; name: string | null } | null;
      scores: ScoreRow[];
    }>;
  }>();

  for (const { shoot, participant, score, user } of rows) {
    let group = grouped.get(shoot.id);
    if (!group) {
      group = { shoot, participants: new Map() };
      grouped.set(shoot.id, group);
    }

    if (!participant) continue;

    let participantGroup = group.participants.get(participant.id);
    if (!participantGroup) {
      participantGroup = { participant, user, scores: [] };
      group.participants.set(participant.id, participantGroup);
    }

    if (score) participantGroup.scores.push(score);
  }

  return Array.from(grouped.values(), ({ shoot, participants }) =>
    toShoot(
      shoot,
      Array.from(participants.values(), ({ participant, user, scores }) =>
        toParticipant(participant, user, scores),
      ),
    ),
  );
}
