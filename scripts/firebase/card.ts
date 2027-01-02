import type { IScoringFormat } from "@/models";
import {
  allowedPointsByArrow,
  hasRoomForScores,
  type Card,
  type CardParticipant,
  type CardScore,
} from "../../src/server/firebase/card";

export { documentBytes, fullyScored, toShoot, type Card } from "../../src/server/firebase/card";

const uid = (n: number) => n.toString(16).padStart(24, "0");

export function makeCard(id: string, createdBy: string, scoringFormat: IScoringFormat, groupSize = 2): Card {
  if (!Number.isInteger(groupSize) || groupSize < 1) throw new RangeError("groupSize must be positive");
  const now = new Date().toISOString();
  let nextId = 1;
  const scores: Record<string, CardScore> = {};
  const participants: CardParticipant[] = Array.from({ length: groupSize }, (_, participantIndex) => {
    const participantId = uid(nextId++);
    const scoreIds = Array.from({ length: scoringFormat.rules.defaultTargets }, (_, stationIndex) => {
      const scoreId = uid(nextId++);
      scores[scoreId] = { participantId, roundNumber: stationIndex + 1, score: null, scoredAt: null };
      return scoreId;
    });
    return {
      id: participantId,
      user: participantIndex === 0 ? createdBy : null,
      guestName: participantIndex === 0 ? null : `Guest ${participantIndex}`,
      guestNameNormalized: participantIndex === 0 ? null : `guest ${participantIndex}`,
      pegColor: null,
      joinedAt: now,
      scoreIds,
    };
  });
  const card: Card = {
    id, createdBy, __v: 0, schemaVersion: 1, clubId: "emulator",
    totalStations: scoringFormat.rules.defaultTargets, completed: false, notes: null,
    participantCount: groupSize, createdAt: now, updatedAt: now, completedAt: null,
    participants, scoringFormat, allowedPoints: allowedPointsByArrow(scoringFormat.rules),
    memberIds: [createdBy], scores, lastMutationId: null,
  };
  if (!hasRoomForScores(card)) throw new RangeError("Fully scored card exceeds Firestore's 1 MiB limit");
  return card;
}
