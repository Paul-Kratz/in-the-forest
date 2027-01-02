import { miss } from "@/lib/scoringFormats";
import type { IScoringZone } from "@/models";
import type { PanelProps } from "./ScorePanel";
import { ScoreButton } from "./ScoreButton";

export function ScoreStopOnFirstHitPanel({ rules, station, onSetScore, disabled }: PanelProps) {
  function scoreButton(zone: IScoringZone) {
    return (
      <ScoreButton
        key={zone.id}
        zone={zone}
        disabled={disabled}
        selected={station?.score === zone.points}
        onClick={() => onSetScore(zone.points)}
      />
    );
  }

  return (
    <>
      {rules.arrows.map(({ label, zones }, index) => (
        <fieldset key={index} className="min-w-0">
          {label && <legend className="mb-2 text-sm font-semibold">{label}</legend>}
          <div className="grid grid-cols-2 gap-3">
            {/* Older scorecards included a miss on every arrow. */}
            {zones.filter(zone => zone.isHit).map(scoreButton)}
          </div>
        </fieldset>
      ))}
      {scoreButton(miss)}
      {station?.score != null && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => onSetScore(null)}
          className="min-h-11 w-full rounded-sm text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50"
        >
          Clear score
        </button>
      )}
    </>
  );
}
