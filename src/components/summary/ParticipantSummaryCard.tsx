import type { IScoringFormat, ShootParticipant } from "@/models";

export function ParticipantSummaryCard({ participant, scoringFormat }: {
  participant: ShootParticipant;
  scoringFormat?: IScoringFormat;
}) {
  const counts = new Map([[0, 0]]);
  for (const arrow of scoringFormat?.rules.arrows ?? []) {
    for (const { points } of arrow.zones) counts.set(points, 0);
  }
  // Retain historical scores even if a club's scoring options have changed.
  for (const { score } of participant.scores) {
    if (score !== null) counts.set(score, (counts.get(score) ?? 0) + 1);
  }
  const average = participant.completedStationCount
    ? (participant.totalScore / participant.completedStationCount).toFixed(2)
    : "—";

  return (
    <article aria-label={`${participant.label} score pattern`} className="min-w-0 border-t border-border py-5">
      <h3 className="font-semibold wrap-anywhere">{participant.label}</h3>
      <p className="mt-1 text-sm text-muted-foreground">Average per scored station: {average}</p>
      <dl className="mt-4 grid grid-cols-4 gap-x-2 gap-y-4 text-center">
        {[...counts].sort(([a], [b]) => b - a).map(([score, count]) => (
          <div key={score} aria-label={`Score ${score} count ${count}`}>
            <dt className="text-xs text-muted-foreground">{score} pts</dt>
            <dd className="mt-1 font-semibold tabular-nums">{count}<span className="sr-only"> times</span></dd>
          </div>
        ))}
      </dl>
    </article>
  );
}
