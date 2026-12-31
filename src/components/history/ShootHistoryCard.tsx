"use client";

import { CLUBS } from "@/clubs";
import { isParticipantUser } from "@/lib/shootScoreVisibility";
import type { IShoot } from "@/models";
import { ChevronRight } from "lucide-react";
import { formatShootDate } from "@/lib/formatShootDate";

type ShootHistoryCardProps = {
  onOpenSummary: (shootId: string) => void;
  shoot: IShoot;
  currentUserId: string;
};

export function ShootHistoryCard({
  onOpenSummary,
  shoot,
  currentUserId,
}: ShootHistoryCardProps) {
  const userParticipant = shoot.participants.find((p) =>
    isParticipantUser(p, currentUserId),
  );
  const metricLabel = userParticipant ? "Your score" : "Top score";
  const metricValue =
    userParticipant?.totalScore ??
    (shoot.participants.length
      ? Math.max(...shoot.participants.map((p) => p.totalScore))
      : "—");
  const clubName = CLUBS[shoot.clubId]?.name ?? shoot.clubId;
  const date = formatShootDate(shoot.createdAt);

  return (
    <li className="relative pb-5 pl-5 last:pb-0 sm:pl-7">
      <span
        aria-hidden="true"
        className="absolute top-0.5 -left-2 h-4 w-4 rounded-full border-2 border-background bg-primary ring-4 ring-background"
      />
      <time
        dateTime={date.dateTime}
        className="mb-1 block text-sm leading-5 text-muted-foreground"
      >
        {date.label}
      </time>
      <article className="border-b border-border pb-1">
        <button
          type="button"
          onClick={() => onOpenSummary(shoot.id)}
          aria-label={`Open shoot from ${date.label} at ${clubName}, ${metricLabel.toLowerCase()} ${metricValue}`}
          className="block min-h-11 w-full min-w-0 rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-foreground"
        >
          <span className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3">
            <span className="min-w-0">
              <span className="block text-base font-semibold">{clubName}</span>
              {shoot.notes?.trim() && (
                <span className="mt-1 flex min-w-0 items-baseline gap-1 text-sm text-muted-foreground">
                  <span className="shrink-0 font-medium">Notes:</span>
                  <span className="min-w-0 truncate">{shoot.notes}</span>
                </span>
              )}
            </span>
            <span className="flex items-center gap-2 text-right">
              <span>
                <span className="block text-xs text-muted-foreground">
                  {metricLabel}
                </span>
                <span className="block text-2xl leading-tight font-semibold tabular-nums">
                  {metricValue}
                </span>
              </span>
              <ChevronRight
                aria-hidden="true"
                className="h-4 w-4 text-muted-foreground"
              />
            </span>
          </span>
        </button>
        <div className="flex min-h-8 items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">
            {shoot.participants.length}{" "}
            {shoot.participants.length === 1 ? "archer" : "archers"}
          </span>
        </div>
      </article>
    </li>
  );
}
