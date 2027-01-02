import { hasTotalOnly } from "@/models";
import type { PanelProps } from "./ScorePanel";
import { ScoreButton } from "./ScoreButton";

export function ScoreAllArrowsPanel({ rules, station, onSetScore, disabled }: PanelProps) {
  if (hasTotalOnly(station)) {
    return (
      <div>
        <p>Recorded score: {station?.score}</p>
        <button type="button" className="min-h-11 underline" disabled={disabled}
          onClick={() => onSetScore(null, 1)}>
          Clear score to enter individual arrows
        </button>
      </div>
    );
  }

  return (
    <>
      {rules.arrows.map(({ zones, label }, index) => {
        const points = station?.arrows?.[index];
        const arrowNumber = index + 1;
        const name = label ?? `Arrow ${arrowNumber}`;
        return (
          <fieldset key={index} className="min-w-0">
            <legend className="flex h-11 w-full items-center justify-between text-sm font-semibold">
              {name}
              {points != null && (
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={`Clear ${name}`}
                  onClick={() => onSetScore(null, arrowNumber)}
                  className="min-h-11 min-w-11 font-normal text-muted-foreground underline underline-offset-4 disabled:opacity-50"
                >
                  Clear
                </button>
              )}
            </legend>
            <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${zones.length}, minmax(0, 1fr))` }}>
              {zones.map(zone => (
                <ScoreButton
                  key={zone.id}
                  zone={zone}
                  stacked
                  disabled={disabled}
                  selected={points === zone.points}
                  onClick={() => onSetScore(zone.points, arrowNumber)}
                />
              ))}
            </div>
          </fieldset>
        );
      })}
      <div className="flex items-center justify-between border-t border-border pt-4">
        <span className="font-semibold">Station score</span>
        <span aria-live="polite" className="text-lg tabular-nums">
          {rules.arrows.map((_, i) => station?.arrows?.[i] ?? "—").join(" + ")}
          {station?.score != null && <strong> = {station.score}</strong>}
        </span>
      </div>
    </>
  );
}
