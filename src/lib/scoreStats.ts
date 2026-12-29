import type { IDenormalizedParticipant, IDenormalizedScore } from "@/models";

export function getParticipantStats(scores: IDenormalizedScore[]) {
  let totalScore = 0;
  let scoredCount = 0;

  for (const { score } of scores) {
    if (score === null) continue;
    totalScore += score;
    scoredCount++;
  }

  return { totalScore, scoredCount };
}

export function getShootStats(participants: IDenormalizedParticipant[]) {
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
