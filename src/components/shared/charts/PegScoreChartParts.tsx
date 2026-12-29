"use client";

import { getPegColorHex } from "@/constants";
import {
  CartesianGrid, Dot, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";

const green = "#123426";
const moss = "#6d7f47";
const axis = { axisLine: false, tickLine: false, tick: { fontSize: 11, fill: moss } };

export type ScorePoint = {
  date: string;
  score: number | null;
  pegColor?: string | null;
};

export function ScoreChart({ data, station = false }: { data: ScorePoint[]; station?: boolean }) {
  return (
    <div className={`bg-card px-1 pt-2 ${station ? "h-[210px]" : "h-[220px]"}`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
          <CartesianGrid stroke="#d8cfb8" strokeDasharray="4 4" />
          <XAxis {...axis} dataKey="date" />
          <YAxis
            {...axis}
            allowDecimals={false}
            tickMargin={6}
            ticks={station ? [0, 4, 8, 10, 14, 16, 20] : undefined}
            width={48}
          />
          <Tooltip content={<PegScoreTooltip />} cursor={{ stroke: moss }} />
          <Line
            type="monotone"
            dataKey="score"
            stroke={green}
            strokeWidth={station ? 2 : 2.5}
            dot={<PegScoreDot />}
            activeDot={{ r: 7, fill: green, stroke: "#fbf7e8", strokeWidth: 2 }}
            connectNulls={station}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

type PegScoreDotProps = {
  cx?: number;
  cy?: number;
  payload?: ScorePoint;
};

const PegScoreDot = ({ cx, cy, payload }: PegScoreDotProps) => {
  if (typeof cx !== "number" || typeof cy !== "number") return null;
  if (payload?.score == null) return null;

  return (
    <Dot
      cx={cx}
      cy={cy}
      r={5}
      fill={getPegColorHex(payload.pegColor)}
      stroke="#fbf7e8"
      strokeWidth={2}
    />
  );
};

type PegScoreTooltipProps = {
  active?: boolean;
  label?: string;
  payload?: Array<{ value?: number | null; payload?: ScorePoint }>;
};

const PegScoreTooltip = ({
  active,
  label,
  payload,
}: PegScoreTooltipProps) => {
  if (!active || !payload?.length) return null;

  const { value: score, payload: point } = payload[0];

  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2 text-sm shadow-md">
      <div className="font-semibold text-(--deep-forest-green)">{label}</div>
      <div className="text-muted-foreground">{score ?? "No score"} points</div>
      <div className="mt-1 flex items-center gap-1.5 text-xs uppercase text-muted-foreground">
        <span
          className="h-4 w-4 rounded-full"
          style={{ backgroundColor: getPegColorHex(point?.pegColor) }}
        />
      </div>
    </div>
  );
};
