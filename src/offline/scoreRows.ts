import type { IScore, IShoot } from "@/models";
import type { CardScore } from "@/server/firebase/card";

export function scoreRow(participantId: string, station: IScore): CardScore {
  const { roundNumber, score, arrows, scoredAt } = station;
  return {
    participantId, roundNumber, score, ...(arrows && { arrows }),
    scoredAt: typeof scoredAt === "string" ? scoredAt : scoredAt?.toISOString() ?? null,
  };
}

export function scoreRows(shoot: IShoot): Record<string, CardScore> {
  return Object.fromEntries(shoot.participants.flatMap(p =>
    p.scores.map(s => [s.id, scoreRow(p.id, s)]),
  ));
}
