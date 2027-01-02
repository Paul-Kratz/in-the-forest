"use client";

import { type IUser, participantView, scoreAt, stationAt } from "@/models";
import { CLUBS, getScoringFormat } from "@/clubs";
import { Button } from "@radix-ui/themes";
import { TreePine } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useLocalShoot } from "@/offline/useLocalShoot";
import { useScoringAccess } from "@/offline/useScoringAccess";
import { ExitDialog } from "./ExitDialog";
import { ParticipantSelector } from "./ParticipantSelector";
import { ScorePanel } from "./ScorePanel";
import { StationNavigationCard } from "./StationNavigationCard";
import { oswald } from "@/fonts/oswald";
import { OptionsDropdown } from "./OptionsDropdown";
import { ScorebookHeader } from "@/components/navigation/ScorebookHeader";
import { ScorebookStatus } from "@/components/shared/ScorebookStatus";
import { scorebookStyles } from "@/components/shared/scorebookTheme";

type ShootPageProps = {
  currentStation: number;
  currentUser: Pick<IUser, "id">;
  resume?: boolean;
  sessionExpires?: string;
  shootId: string;
};

function LockedShoot() {
  return (
    <ScorebookStatus
      title="Scorecard locked"
      description="Sign in as the owner and reopen this shoot. Unsynced scores stay on this device."
    >
      <Button onClick={() => window.location.reload()}>Reload</Button>
    </ScorebookStatus>
  );
}

export function ShootPage(props: ShootPageProps) {
  const { currentUser, shootId, currentStation } = props;
  const hasAccess = useScoringAccess(currentUser.id, props.sessionExpires);
  if (!hasAccess) return <LockedShoot />;
  return (
    <ShootStation
      key={`${currentUser.id}:${shootId}:${currentStation}`}
      {...props}
    />
  );
}

function ShootStation({
  currentStation: initialStation,
  currentUser,
  shootId,
  sessionExpires,
  resume,
}: ShootPageProps) {
  const router = useRouter();
  const card = useLocalShoot(
    shootId,
    currentUser.id,
    initialStation,
    resume,
    sessionExpires,
  );
  const { shoot, currentStation, invalidStation, changePosition } = card;

  useEffect(() => {
    if (shoot && invalidStation)
      router.replace(`/shoot/${encodeURIComponent(shootId)}/1`);
  }, [invalidStation, router, shoot, shootId]);

  if (card.denied) return <LockedShoot />;
  if (card.loading) {
    return (
      <ScorebookStatus
        title="Opening your shoot"
        loadingLabel="Loading shoot"
      />
    );
  }

  if (!shoot) {
    return (
      <ScorebookStatus
        title="Unable to load shoot"
        description="Check your connection and try again."
      >
        <Button
          disabled={card.isFetching}
          onClick={() => void card.refetch()}
          className={scorebookStyles.primaryButton}
        >
          {card.isFetching ? "Trying again…" : "Try again"}
        </Button>
        <Button
          variant="ghost"
          onClick={() => router.push("/")}
          className={scorebookStyles.secondaryButton}
        >
          Back to setup
        </Button>
      </ScorebookStatus>
    );
  }
  if (invalidStation) {
    return (
      <ScorebookStatus title="Opening station" loadingLabel="Loading station" />
    );
  }
  const participants = shoot.participants.map((p) =>
    participantView(p, currentUser.id),
  );
  const selectedParticipant =
    participants.find((p) => p.id === card.selectedParticipantId) ??
    participants[0] ??
    null;
  const station = stationAt(selectedParticipant, currentStation);
  const remainingScoreCount = shoot.totalScoreSlots - shoot.scoredCount;
  const stationCompletionCounts = Array.from(
    { length: shoot.totalStations },
    (_, i) => participants.filter((p) => scoreAt(p, i + 1) !== null).length,
  );
  const participantCount = participants.length;

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <ScorebookHeader
        rightSlot={
          <OptionsDropdown shoot={shoot} disableExit={!card.canFinish} />
        }
      />
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-5 px-5 pt-6 pb-28 sm:px-8 sm:pt-8">
        <div>
          <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <p>{CLUBS[shoot.clubId]?.name}</p>
            <p>
              {stationCompletionCounts[currentStation - 1] ?? 0}/
              {participantCount} scored
            </p>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h1
              className={`${oswald.className} text-4xl font-normal leading-tight`}
            >
              Station {currentStation}
            </h1>
            {selectedParticipant && (
              <h2 className="min-w-0 wrap-break-word text-base font-semibold">
                {selectedParticipant.label}
                {selectedParticipant.isGuest && (
                  <span className="ml-2 text-sm font-normal text-muted-foreground">
                    Guest
                  </span>
                )}
              </h2>
            )}
          </div>
        </div>
        <ParticipantSelector
          currentStation={currentStation}
          disabled={!card.canNavigate}
          onSelect={(id) => changePosition(currentStation, id)}
          participants={participants}
          selectedParticipantId={selectedParticipant?.id ?? null}
        />

        {card.status && (
          <p role="status" className="text-center text-sm">
            {card.status}
          </p>
        )}
        {card.warning && (
          <p role="alert" className="text-center text-sm text-red-800">
            {card.warning}
          </p>
        )}

        <ScorePanel
          scoringFormat={getScoringFormat(shoot)}
          station={station}
          disabled={!card.canScore}
          onSetScore={(score, arrowNumber) => {
            if (selectedParticipant)
              void card.setScore(selectedParticipant.id, score, arrowNumber);
          }}
        />

        {currentStation === shoot.totalStations && (
          <div className="justify-center flex flex-col mx-4 my-2">
            {remainingScoreCount > 0 && (
              <p className="text-xs text-red-700 mb-2 text-center">
                You have {remainingScoreCount} scores left to track. Are you
                sure you want to finish the shoot?
              </p>
            )}
            {card.offline && (
              <p role="status" className="mb-2 text-center text-sm">
                Reconnect to finish your shoot.
              </p>
            )}
            <ExitDialog
              isShootFinished={true}
              disableSave={!card.canFinish}
              shoot={shoot}
              triggerComponent={
                <Button
                  size="3"
                  className="min-h-12! bg-primary! bg-none! text-white! shadow-none!"
                  style={{ width: "100%" }}
                  disabled={!card.canFinish}
                >
                  <>
                    <TreePine className="w-5 h-5 mr-1" />
                    Finish shoot
                  </>
                </Button>
              }
            />
          </div>
        )}
      </main>

      <StationNavigationCard
        currentStation={currentStation}
        disabled={!card.canNavigate}
        onStationChange={(next) => changePosition(next, null)}
        participantCount={participantCount}
        stationCompletionCounts={stationCompletionCounts}
        totalStations={shoot.totalStations}
      />
    </div>
  );
}
