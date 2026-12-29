"use client";

import { SetupSelect } from "@/components/pages/setup/SetupSelect";
import { CLUBS } from "@/constants";
import { scoreAt, type IShootChartData } from "@/models";
import { MapPin, Target, TreePine, TrendingUp } from "lucide-react";
import { useState } from "react";
import { ScoreChart, type ScorePoint } from "./PegScoreChartParts";

const shortDate = new Intl.DateTimeFormat("en-GB", { month: "short", day: "numeric" });
const clubId = (shoot: IShootChartData) => shoot.clubId || "carrowmore";

function Stat({ label, value, helper }: {
  label: string;
  value: string | number;
  helper?: string;
}) {
  return (
    <div>
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="font-bold leading-tight text-(--deep-forest-green)">{value}</div>
      {helper && <div className="text-xs text-muted-foreground">{helper}</div>}
    </div>
  );
}

function ScoreStats({ points }: { points: ScorePoint[] }) {
  const scores = points.map(point => point.score).filter(score => score !== null);
  const sum = scores.reduce((total, score) => total + score, 0);
  return (
    <>
      <Stat label="Best" value={scores.length ? Math.max(...scores) : "-"} />
      <Stat label="Average" value={scores.length ? Math.round(sum / scores.length) : "-"} />
    </>
  );
}

export default function ShootsLineChart({ data }: { data: IShootChartData[] }) {
  const [club, setClub] = useState("all");
  const [selectedStation, setSelectedStation] = useState(1);
  const clubs = [...new Set(data.map(clubId))].filter(id => CLUBS[id]);
  // The server already sends rounds oldest first, including unfinished rounds.
  const rounds = club === "all" ? data : data.filter(shoot => clubId(shoot) === club);
  const latest = rounds.at(-1)?.participant.totalScore;
  if (latest === undefined) {
    return (
      <div className="rounded-sm border border-border bg-card p-5 text-center">
        <TreePine className="mx-auto mb-2 h-8 w-8 text-(--deep-forest-green)" />
        <h3 className="font-semibold text-(--deep-forest-green)">No trends yet</h3>
        <p className="text-sm text-muted-foreground">
          Shoot statistics will appear once you have scored a round.
        </p>
      </div>
    );
  }

  const stationCount = Math.max(1, ...rounds.map(shoot => CLUBS[clubId(shoot)]?.totalStations ?? 18));
  const station = Math.min(selectedStation, stationCount);

  const totals: ScorePoint[] = [];
  const stations: ScorePoint[] = [];
  for (const { createdAt, participant } of rounds) {
    const point = { date: shortDate.format(new Date(createdAt)), pegColor: participant.pegColor };
    totals.push({ ...point, score: participant.totalScore });
    stations.push({ ...point, score: scoreAt(participant, station) });
  }

  const previous = rounds.at(-2)?.participant.totalScore;
  const change = previous === undefined ? null : latest - previous;
  const changeLabel = change === null
    ? "First result"
    : `${change >= 0 ? "+" : ""}${change} from previous`;

  return (
    <div className="rounded-sm border border-border bg-card p-4 sm:p-5">
      <div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">
        <TrendingUp className="h-3.5 w-3.5" />
        Trends
      </div>
      <h3 className="mb-3 text-lg font-bold leading-tight text-(--deep-forest-green)">
        Score trend
      </h3>
      <div className="mb-3 flex flex-wrap gap-2 pb-1">
        <SetupSelect
          label="Clubs"
          value={club}
          onValueChange={setClub}
          options={[
            { value: "all", label: "All clubs" },
            ...clubs.map(id => ({ value: id, label: CLUBS[id].name })),
          ]}
          fullWidth
        />
      </div>

      <div className="grid grid-cols-2 gap-x-5 gap-y-3 border-b border-border/70 pb-3 text-xl">
        <Stat label="Rounds" value={rounds.length} />
        <ScoreStats points={totals} />
        <Stat label="Latest" value={latest} helper={changeLabel} />
      </div>
      <div className="mb-2 flex items-center gap-2 pt-3 text-sm font-semibold text-(--deep-forest-green)">
        <Target className="h-4 w-4" />
        Total score
      </div>
      <ScoreChart data={totals} />

      <section className="mt-3 border-t border-border/70 pt-3">
        <div className="mb-1 flex items-center gap-2 text-sm font-semibold text-(--deep-forest-green)">
          <MapPin className="h-4 w-4" />
          Station trend
        </div>
        <p className="mb-3 text-xs text-muted-foreground">
          Track one station across previous rounds.
        </p>
        <div className="mb-2 grid grid-cols-3 gap-x-4 text-lg">
          <Stat label="Station" value={station} />
          <ScoreStats points={stations} />
        </div>
        <div className="-mx-1 mb-3 flex gap-1.5 overflow-x-auto px-1 pb-1">
          {Array.from({ length: stationCount }, (_, index) => index + 1).map(number => (
            <button
              key={number}
              type="button"
              aria-pressed={number === station}
              aria-label={`Show station ${number} trend`}
              onClick={() => setSelectedStation(number)}
              className={`grid h-11 w-11 shrink-0 place-items-center rounded-sm border text-sm font-bold transition-colors ${
                number === station
                  ? "border-(--deep-forest-green) bg-(--deep-forest-green) text-primary-foreground"
                  : "border-border bg-card/75 text-(--deep-forest-green)"
              }`}
            >
              {number}
            </button>
          ))}
        </div>
        <ScoreChart data={stations} station />
      </section>
    </div>
  );
}
