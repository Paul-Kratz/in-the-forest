import { shoots, users, type StoredParticipant } from "@/db/schema";
import { getParticipantStats, getShootStats } from "@/lib/scoreStats";
import { db } from "@/db/client";
import { desc, inArray, sql, type SQL } from "drizzle-orm";

export function hasParticipant(userId: string) {
  return sql`${shoots.participants} @> ${JSON.stringify([{ userId }])}::jsonb`;
}

type ParticipantUser = string | { id: string; name: string | null } | null;

export function toParticipant<User extends ParticipantUser>(
  row: StoredParticipant,
  user: User,
) {
  return {
    id: row.id,
    user,
    guestName: row.guestName,
    guestNameNormalized: row.guestNameNormalized,
    pegColor: row.pegColor,
    joinedAt: row.joinedAt,
    scores: row.scores,
    ...getParticipantStats(row.scores),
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
    scoringFormat: shoot.scoringFormat,
  };
}

export async function readShoots(condition: SQL) {
  const rows = await db
    .select()
    .from(shoots)
    .where(condition)
    .orderBy(desc(shoots.createdAt), desc(shoots.id));

  const ids = new Set<string>();
  for (const shoot of rows) {
    for (const { userId } of shoot.participants) {
      if (userId) ids.add(userId);
    }
  }
  const archers = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, [...ids]));
  const byId = new Map(archers.map((user) => [user.id, user]));

  return rows.map((shoot) =>
    toShoot(
      shoot,
      shoot.participants.map((p) =>
        toParticipant(p, p.userId ? (byId.get(p.userId) ?? null) : null),
      ),
    ),
  );
}
