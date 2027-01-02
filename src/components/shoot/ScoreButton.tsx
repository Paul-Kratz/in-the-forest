import type { IScoringZone } from "@/models";
import { Check } from "lucide-react";

type Props = {
  zone: IScoringZone;
  selected: boolean;
  disabled?: boolean;
  stacked?: boolean;
  onClick: () => void;
};

export function ScoreButton({ zone, selected, disabled, stacked, onClick }: Props) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-pressed={selected}
      className={`relative flex w-full min-w-0 items-center justify-center rounded-sm border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground disabled:opacity-50
        ${stacked ? "min-h-18 flex-col gap-0.5" : "min-h-16 gap-2 px-3 py-2"}
        ${selected ? "border-foreground bg-foreground text-white" : "border-input bg-card hover:border-foreground"}`}
    >
      <span className={`font-semibold tabular-nums ${stacked ? "text-2xl" : "text-3xl"}`}>
        {zone.points}
      </span>
      {zone.label !== String(zone.points) && (
        <span className={stacked ? "text-xs" : "text-sm"}>{zone.label}</span>
      )}
      {selected && <Check aria-hidden="true" className="absolute right-1 top-1 h-3.5 w-3.5" />}
    </button>
  );
}
