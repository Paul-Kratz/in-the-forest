import { participants, scores, shoots, users } from "@/db/schema";
import { getParticipantStats, getShootStats } from "@/helpers/scoreStats";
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
  return {
    id: row.id,
    user,
    guestName: row.guestName,
    guestNameNormalized: row.guestNameNormalized,
    pegColor: row.pegColor,
    joinedAt: row.joinedAt,
    scores: participantScores.map(({ id, roundNumber, score, scoredAt }) => ({
      id, roundNumber, score, scoredAt,
    })),
    ...getParticipantStats(participantScores),
  };
}

export function toShoot<User extends ParticipantUser>(
  shoot: typeof shoots.$inferSelect,
  shootParticipants: ReturnType<typeof toParticipant<User>>[],
) {
  return {
    id: shoot.id,
    schemaVersion: shoot.schemaVersion,
    __v: shoot.version,
    createdBy: shoot.createdBy,
    clubId: shoot.clubId,
    totalStations: shoot.totalStations,
    completed: shoot.completed,
    notes: shoot.notes,
    createdAt: shoot.createdAt,
    updatedAt: shoot.updatedAt,
    completedAt: shoot.completedAt,
    ...getShootStats(shootParticipants),
    participantCount: shootParticipants.length,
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
