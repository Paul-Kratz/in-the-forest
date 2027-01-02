import { hasTotalOnly, type IParticipant, type IScore, type IScoringFormatRules } from "@/models";

// A station counts only when every required arrow has a result. A miss is zero.
export function scoreStation(
  station: IScore,
  rules: IScoringFormatRules | undefined,
  score: number | null,
  arrowNumber?: number,
) {
  if (!rules || rules.stopOnFirstHit) {
    return arrowNumber == null ? { score } : null;
  }

  if (!arrowNumber || !Number.isInteger(arrowNumber)) return null;
  const arrow = rules.arrows[arrowNumber - 1];
  if (!arrow || (score !== null && !arrow.zones.some(zone => zone.points === score))) return null;

  // Older cards may have only a total. Clear it before replacing it with arrows.
  if (hasTotalOnly(station) && score !== null) return null;

  const arrows = rules.arrows.map((_, i) =>
    i + 1 === arrowNumber ? score : station.arrows?.[i] ?? null,
  );
  const total = arrows.every(points => points !== null)
    ? arrows.reduce((sum, points) => sum + points, 0)
    : null;
  return { arrows, score: total };
}

export function getParticipantStats(scores: IScore[]) {
  let totalScore = 0;
  let scoredCount = 0;

  for (const { score } of scores) {
    if (score === null) continue;
    totalScore += score;
    scoredCount++;
  }

  return { totalScore, scoredCount };
}

export function getShootStats(participants: IParticipant[]) {
  let firstScoredAt: Date | null = null;
  let scoredCount = 0;

  for (const participant of participants) {
    scoredCount += participant.scoredCount;
    for (const { scoredAt } of participant.scores) {
      if (!scoredAt) continue;
      const date = typeof scoredAt === "string" ? new Date(scoredAt) : scoredAt;
      if (!firstScoredAt || date < firstScoredAt) firstScoredAt = date;
    }
  }

  return { firstScoredAt, scoredCount };
}
