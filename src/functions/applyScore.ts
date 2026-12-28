import { getParticipantStats, getShootStats } from "@/helpers/scoreStats";
import type { IShootDenormalized } from "@/models";

export interface ScoreEdit {
  participantId: string;
  roundNumber: number;
  score: number | null;
  createdAt: number;
}

export function applyScore(shoot: IShootDenormalized, edit: ScoreEdit): IShootDenormalized {
  const participant = shoot.participants.find((p) => p.id === edit.participantId);
  if (!participant) return shoot;

  const index = participant.scores.findIndex((s) => s.roundNumber === edit.roundNumber);
  if (index === -1) return shoot;

  const scores = [...participant.scores];
  scores[index] = {
    ...scores[index],
    score: edit.score,
    scoredAt: edit.score === null ? null : new Date(edit.createdAt),
  };

  const updated = { ...participant, scores, ...getParticipantStats(scores) };
  const participants = shoot.participants.map((p) => p === participant ? updated : p);

  return { ...shoot, participants, ...getShootStats(participants) };
}
