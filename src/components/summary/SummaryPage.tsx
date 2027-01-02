"use client";

import { getScoringFormat } from "@/clubs";
import { type IShoot, participantView } from "@/models";
import { ArrowLeft, ChevronDown, Trash2 } from "lucide-react";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useDeleteShoot } from "@/hooks/queries";
import { ScoreQueueError } from "@/offline/scoreQueue";
import { scoreRows } from "@/offline/scoreRows";
import { firebaseEnabled } from "@/lib/runtimeConfig";
import { DeleteShootDialog } from "./DeleteShootDialog";
import { oswald } from "@/fonts/oswald";
import { ParticipantSummaryCard } from "./ParticipantSummaryCard";
import { StationBreakdownCard } from "./StationBreakdownCard";
import { SummaryHeaderCard } from "./SummaryHeaderCard";
import { ArcherTotals } from "./ArcherTotals";
import { ScorebookHeader } from "@/components/navigation/ScorebookHeader";

export const SummaryPage = ({
  currentUserId,
  shootInfo: shoot,
}: {
  currentUserId: string;
  shootInfo: IShoot;
}) => {
  const router = useRouter();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const { mutateAsync: deleteShoot, isPending: isDeleting } = useDeleteShoot();
  const isOwner = shoot.createdBy === currentUserId;
  const participants = shoot.participants.map((p) =>
    participantView(p, currentUserId),
  );
  const detailedParticipants = participants.filter(
    (participant) =>
      participant.scoreDetailsVisible && (isOwner || participant.isCurrentUser),
  );

  const handleDelete = async () => {
    if (isDeleting || !isOwner) return;
    setDeleteError(null);
    try {
      await deleteShoot({
        shootId: shoot.id, expectedVersion: shoot.__v,
        ...(firebaseEnabled && { expectedScores: scoreRows(shoot) }),
      });
      router.replace("/history");
      router.refresh();
    } catch (error) {
      setDeleteError(
        error instanceof ScoreQueueError
          ? error.message
          : "The shoot could not be deleted. Please try again.",
      );
    }
  };

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <ScorebookHeader
        rightSlot={
          <button
            type="button"
            onClick={() => window.history.back()}
            className="inline-flex min-h-11 items-center gap-2 rounded-sm px-2 text-sm text-primary-foreground/85 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <ArrowLeft aria-hidden="true" className="h-4 w-4" /> Back
          </button>
        }
      />
      <main className="mx-auto w-full max-w-2xl px-5 pt-8 pb-[max(3rem,env(safe-area-inset-bottom))] sm:px-8 sm:pt-12">
        <h1
          className={`${oswald.className} text-4xl leading-tight font-normal wrap-anywhere`}
        >
          Shoot summary
        </h1>
        <SummaryHeaderCard isOwner={isOwner} shootInfo={shoot} />
        {participants.length === 0 ? (
          <p className="mt-8 border-t border-border pt-6 text-muted-foreground">
            There are no archers in this shoot.
          </p>
        ) : (
          <>
            <section aria-labelledby="summary-archers" className="mt-8">
              <h2 id="summary-archers" className="text-lg font-semibold">
                Archers
              </h2>
              <ArcherTotals
                participants={participants}
                totalStations={shoot.totalStations}
              />
            </section>
            {detailedParticipants.length > 0 && (
              <>
                <section aria-labelledby="summary-stations" className="mt-8">
                  <h2
                    id="summary-stations"
                    className="mb-2 text-lg font-semibold"
                  >
                    Station scorecard
                  </h2>
                  <StationBreakdownCard
                    participants={detailedParticipants}
                    totalStations={shoot.totalStations}
                  />
                </section>
                <details className="group mt-8 border-y border-border">
                  <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 rounded-sm py-3 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground [&::-webkit-details-marker]:hidden">
                    Score patterns{" "}
                    <ChevronDown
                      aria-hidden="true"
                      className="h-4 w-4 shrink-0 group-open:rotate-180"
                    />
                  </summary>
                  <div className="grid gap-x-6 sm:grid-cols-2">
                    {detailedParticipants.map((participant) => (
                      <ParticipantSummaryCard
                        key={participant.id}
                        participant={participant}
                        scoringFormat={getScoringFormat(shoot)}
                      />
                    ))}
                  </div>
                </details>
              </>
            )}
          </>
        )}
        {isOwner && (
          <div className="mt-8 border-t border-border pt-4">
            <button
              type="button"
              onClick={() => {
                setDeleteError(null);
                setDeleteOpen(true);
              }}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-sm border border-red-800 px-3 text-sm font-semibold text-red-800 hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-800"
            >
              <Trash2 aria-hidden="true" className="h-4 w-4" /> Delete shoot
            </button>
          </div>
        )}
      </main>
      <DeleteShootDialog
        open={deleteOpen}
        isDeleting={isDeleting}
        error={deleteError}
        onConfirm={handleDelete}
        onOpenChange={() => {
          if (!isDeleting) setDeleteOpen(false);
        }}
      />
    </div>
  );
};
