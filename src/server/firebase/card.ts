import { getParticipantStats, getShootStats } from "@/lib/scoreStats";
import type { IParticipant, IScoringFormat, IScoringFormatRules, IShoot } from "@/models";

export type CardParticipant = {
  id: string;
  user: string | null;
  guestName: string | null;
  guestNameNormalized: string | null;
  pegColor: string | null;
  joinedAt: string;
  scoreIds: string[];
};

export type CardScore = {
  participantId: string;
  roundNumber: number;
  score: number | null;
  arrows?: (number | null)[];
  scoredAt: string | null;
};

export type Card<Format extends IScoringFormat | null = IScoringFormat> = {
  id: string;
  __v: number;
  schemaVersion: number;
  createdBy: string;
  clubId: string;
  totalStations: number;
  completed: boolean;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  participantCount: number;
  scoringFormat: Format;
  participants: CardParticipant[];
  allowedPoints: Record<string, number[]>;
  memberIds: string[];
  scores: Record<string, CardScore>;
  lastMutationId: string | null;
  changedScoreId?: string;
};

export type PublicUser = { id: string; name: string | null };

const MAX_BYTES = 1_048_576;
const MAX_ISO_DATE = "9999-12-31T23:59:59.999Z";
const sortedUnique = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);

export function allowedPointsByArrow(rules: IScoringFormatRules) {
  if (rules.stopOnFirstHit) {
    const hits = rules.arrows.flatMap(({ zones }) =>
      zones.filter(({ isHit }) => isHit).map(({ points }) => points),
    );
    return { "1": sortedUnique([0, ...hits]) };
  }
  return Object.fromEntries(rules.arrows.map(({ zones }, index) =>
    [String(index + 1), sortedUnique(zones.map(({ points }) => points))],
  ));
}

export function fullyScored(card: Card): Card {
  const { arrows, stopOnFirstHit } = card.scoringFormat.rules;
  const arrowScores = arrows.map(({ zones }) => Math.max(0, ...zones.map(({ points }) => points)));
  const score = stopOnFirstHit
    ? arrowScores[0] ?? 0
    : arrowScores.reduce((a, b) => a + b, 0);
  const scores = Object.fromEntries(Object.entries(card.scores).map(([id, row]) => [id, {
    ...row,
    score,
    ...(!stopOnFirstHit ? { arrows: arrowScores } : {}),
    scoredAt: MAX_ISO_DATE,
  }]));
  return {
    ...card,
    completed: true,
    updatedAt: MAX_ISO_DATE,
    completedAt: MAX_ISO_DATE,
    changedScoreId: Object.keys(scores)[0],
    scores,
  };
}

// Firestore's documented size model: document name + field names + encoded values.
export function documentBytes(card: Card<IScoringFormat | null>): number {
  const encoder = new TextEncoder();
  const bytes = (s: string) => encoder.encode(s).length;
  const valueSize = (value: unknown): number => {
    if (value === null || typeof value === "boolean") return 1;
    if (typeof value === "number") return 8;
    if (typeof value === "string") return bytes(value) + 1;
    if (Array.isArray(value)) return value.reduce((n, item) => n + valueSize(item), 0);
    if (typeof value === "object") return 32 + Object.entries(value).reduce((n, [key, item]) => n + bytes(key) + 1 + valueSize(item), 0);
    throw new TypeError("Unsupported Firestore value");
  };
  return 16 + bytes("shoots") + 1 + bytes(card.id) + 1 + valueSize(card);
}

export function hasRoomForScores(card: Card) {
  return documentBytes({
    ...fullyScored(card),
    lastMutationId: "00000000-0000-0000-0000-000000000000",
  }) <= MAX_BYTES;
}

export function toParticipant<User extends IParticipant["user"]>(
  card: Card<IScoringFormat | null>,
  participant: CardParticipant,
  user: User,
) {
  const scores = participant.scoreIds.map((id) => {
    const { roundNumber, score, arrows, scoredAt } = card.scores[id];
    return { id, roundNumber, score, ...(arrows ? { arrows } : {}), scoredAt };
  });
  return {
    id: participant.id,
    user,
    guestName: participant.guestName,
    guestNameNormalized: participant.guestNameNormalized,
    pegColor: participant.pegColor,
    joinedAt: participant.joinedAt,
    scores,
    ...getParticipantStats(scores),
  };
}

export function toShoot(
  card: Card<IScoringFormat | null>,
  users?: ReadonlyMap<string, PublicUser>,
): IShoot {
  const participants = card.participants.map((participant) => {
    const uid = participant.user;
    const user = users && uid ? users.get(uid) ?? null : uid;
    return toParticipant(card, participant, user);
  });
  return {
    id: card.id,
    __v: card.__v,
    schemaVersion: card.schemaVersion,
    createdAt: card.createdAt,
    updatedAt: card.updatedAt,
    completedAt: card.completedAt,
    createdBy: card.createdBy,
    clubId: card.clubId,
    totalStations: card.totalStations,
    completed: card.completed,
    notes: card.notes,
    participantCount: participants.length,
    scoringFormat: card.scoringFormat,
    participants,
    ...getShootStats(participants),
    totalScoreSlots: participants.length * card.totalStations,
  };
}
