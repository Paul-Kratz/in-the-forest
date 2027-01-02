"use client";

import type { IScore, IScoringFormat, IScoringFormatRules } from "@/models";
import { ScoreStopOnFirstHitPanel } from "./ScoreStopOnFirstHitPanel";
import { ScoreAllArrowsPanel } from "./ScoreAllArrowsPanel";

type Props = {
  station?: IScore;
  disabled?: boolean;
  onSetScore: (score: number | null, arrowNumber?: number) => void;
};

export type PanelProps = Props & { rules: IScoringFormatRules };

export function ScorePanel({ scoringFormat, ...props }: Props & { scoringFormat?: IScoringFormat }) {
  if (!scoringFormat) {
    return (
      <div role="status">
        <p>No scoring format is available for this shoot.</p>
        {props.station?.score != null && <p>Recorded score: {props.station.score}</p>}
      </div>
    );
  }

  const { rules } = scoringFormat;
  const Panel = rules.stopOnFirstHit ? ScoreStopOnFirstHitPanel : ScoreAllArrowsPanel;
  return (
    <section aria-label="Score for archer" className="space-y-4">
      <Panel rules={rules} {...props} />
    </section>
  );
}
