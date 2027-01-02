import { getParticipantStats, getShootStats, scoreStation } from "@/lib/scoreStats";
import type { IShoot, ScoreEdit } from "@/models";

export function applyScore(shoot: IShoot, edit: ScoreEdit): IShoot {
  const participant = shoot.participants.find(
    (p) => p.id === edit.participantId,
  );
  if (!participant) return shoot;

  const index = participant.scores.findIndex(
    (s) => s.roundNumber === edit.roundNumber,
  );
  if (index === -1) return shoot;

  const result = scoreStation(
    participant.scores[index], shoot.scoringFormat?.rules, edit.score, edit.arrowNumber,
  );
  if (!result) return shoot;

  const scores = [...participant.scores];
  scores[index] = {
    ...scores[index],
    ...result,
    scoredAt: result.score === null ? null : new Date(edit.createdAt),
  };

  const updated = { ...participant, scores, ...getParticipantStats(scores) };
  const participants = shoot.participants.map((p) =>
    p === participant ? updated : p,
  );

  return { ...shoot, participants, ...getShootStats(participants) };
}
