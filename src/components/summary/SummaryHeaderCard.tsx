import { CLUBS } from "@/clubs";
import type { IShoot } from "@/models";
import { formatShootDate } from "@/lib/formatShootDate";

export function SummaryHeaderCard({
  isOwner,
  shootInfo,
}: {
  isOwner: boolean;
  shootInfo: IShoot;
}) {
  const status = shootInfo.completed
    ? "Complete"
    : shootInfo.scoredCount === shootInfo.totalScoreSlots &&
        shootInfo.participants.length > 0
      ? "All scored"
      : "In progress";

  return (
    <div className="mt-4 space-y-2 text-sm leading-relaxed text-muted-foreground">
      <p className="font-semibold text-foreground">
        {CLUBS[shootInfo.clubId]?.name ?? shootInfo.clubId}
      </p>
      <p>{formatShootDate(shootInfo.createdAt).label}</p>
      <p>
        {status} · {shootInfo.totalStations} stations ·{" "}
        {shootInfo.participants.length}{" "}
        {shootInfo.participants.length === 1 ? "archer" : "archers"}
      </p>
      {isOwner && <p>Tracked by you</p>}
      {shootInfo.notes?.trim() && (
        <div className="mt-4 border-l-2 border-border pl-3">
          <p className="font-semibold text-foreground">Notes</p>
          <p className="whitespace-pre-wrap wrap-anywhere">{shootInfo.notes}</p>
        </div>
      )}
    </div>
  );
}
