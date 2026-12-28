"use client";

import { IUser, Shoot } from "@/models";
import { Button, Theme } from "@radix-ui/themes";
import { TreePine } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocalShoot } from "@/hooks/useLocalShoot";
import { useGetShoot } from "@/hooks/queries";
import { useOfflineBackup, useScoringAccess } from "@/hooks/useScoringAccess";
import { useScoreSync } from "@/hooks/useScoreSync";
import { saveLocalScore, savePosition } from "@/functions/localDb";
import { ExitDialog } from "@/components/pages/shoot/ExitDialog";
import { ScoreRecovery } from "./shoot/ScoreRecovery";
import { ParticipantSelector } from "./shoot/ParticipantSelector";
import { ScorePanel } from "./shoot/ScorePanel";
import { StationNavigationCard } from "./shoot/StationNavigationCard";
import { scorebookTheme } from "../shared/scorebookTheme";
import { oswald } from "@/fonts/oswald";
import { OptionsDropdown } from "./shoot/OptionsDropdown";
import { ScorebookHeader } from "../shared/ScorebookHeader";
import { ScorebookStatus } from "../shared/ScorebookStatus";
import { scorebookStyles } from "../shared/scorebookTheme";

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
  return <ShootStation key={`${currentUser.id}:${shootId}:${currentStation}`} {...props} />;
}

function ShootStation({ currentStation: initialStation, currentUser, shootId, sessionExpires, resume }: ShootPageProps) {
  const router = useRouter();
  const { data, isLoading, isError, refetch, isFetching, isFetchedAfterMount } =
    useGetShoot(shootId, initialStation, currentUser.id);
  const [preview, setPreview] = useState<{ currentStation: number; selectedParticipantId: string | null }>();

  // Only a fresh response can open the local scorecard for editing.
  const card = isFetchedAfterMount && !isError ? data : undefined;
  const localId = card?.local?.id;
  const legacy = card?.local && !card.local.syncVersion;
  const finishedElsewhere = card?.local && card.shoot.completed;
  const editableId = legacy || finishedElsewhere ? undefined : localId;
  const { syncNow, error, denied, offline, waiting } = useScoreSync(
    editableId,
    currentUser.id,
    card?.offline ? "restored" : "scoring",
  );
  const canReopen = useOfflineBackup(syncNow ? localId : undefined, currentUser.id, sessionExpires, card?.revision);

  const { snapshot, busy, save, error: saveError } = useLocalShoot(localId, currentUser.id, !!syncNow);
  const local = localId && snapshot ? snapshot.local : undefined;
  const shootData = local?.shoot ?? card?.shoot;
  const shoot = useMemo(
    () => (shootData ? Shoot.from(shootData, currentUser.id) : null),
    [shootData, currentUser.id],
  );

  // A direct link chooses the opening station. Offline resume uses the saved position.
  const opening = !resume && snapshot?.commit === 0 && local && initialStation !== local.currentStation;
  const readOnly = !editableId || !!error;
  const position = readOnly && preview ? preview : opening ? undefined : local;
  const currentStation = position?.currentStation ?? initialStation;
  const isInvalidStation = !Number.isSafeInteger(currentStation) || currentStation < 1 ||
    Boolean(shoot && currentStation > shoot.totalStations);

  useEffect(() => {
    if (shoot && isInvalidStation) router.replace(`/shoot/${encodeURIComponent(shootId)}/1`);
  }, [isInvalidStation, router, shoot, shootId]);

  useEffect(() => {
    if (!opening || !localId || !syncNow || isInvalidStation || busy || saveError) return;
    void save(() => savePosition(localId, currentUser.id, initialStation, null), "Couldn’t open this station. Reload to try again.");
  }, [opening, localId, currentUser.id, initialStation, syncNow, isInvalidStation, busy, saveError, save]);

  const previousStation = useRef<number>(undefined);
  useEffect(() => {
    if (!shoot || isInvalidStation || busy || (localId && !local)) return;
    if (previousStation.current !== undefined && previousStation.current !== currentStation) {
      window.history.replaceState(null, "", `/shoot/${shootId}/${currentStation}`);
    }
    previousStation.current = currentStation;
  }, [shoot, shootId, localId, local, currentStation, isInvalidStation, busy]);

  if (denied) return <LockedShoot />;
  if (isLoading || (!isFetchedAfterMount && isFetching) || (localId && snapshot === undefined)) {
    return (
      <ScorebookStatus
        title="Opening your shoot"
        loadingLabel="Loading shoot"
      />
    );
  }

  if (isError || !shoot) {
    return (
      <ScorebookStatus
        title="Unable to load shoot"
        description="Check your connection and try again."
      >
        <Button
          disabled={isFetching}
          onClick={() => void refetch()}
          className={scorebookStyles.primaryButton}
        >
          {isFetching ? "Trying again…" : "Try again"}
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
  if (isInvalidStation) {
    return (
      <ScorebookStatus title="Opening station" loadingLabel="Loading station" />
    );
  }
  const participants = shoot.participants;

  const selectedParticipant = shoot.getParticipantById(position?.selectedParticipantId ?? null) ?? shoot.firstParticipant;
  const currentScore = selectedParticipant?.getScoreForStation(currentStation) ?? null;
  const participantCount = participants.length;
  const disabled = busy || (!readOnly && (!syncNow || !local || opening));
  const scoringDisabled = disabled || !syncNow || !local;
  const disableExit = scoringDisabled || offline || snapshot?.pending;

  async function handleSetScore(score: number | null) {
    if (scoringDisabled || !selectedParticipant) return;
    const saved = await save(() => saveLocalScore({
      shootId: local.id,
      userId: currentUser.id,
      participantId: selectedParticipant.id,
      roundNumber: currentStation,
      score,
    }), "Couldn't save on this phone. Please try again.");
    if (saved) syncNow();
  }

  function changePosition(station: number, participantId: string | null) {
    if (disabled) return;
    if (readOnly) {
      setPreview({ currentStation: station, selectedParticipantId: participantId });
    } else if (local) {
      void save(() => savePosition(local.id, currentUser.id, station, participantId),
        "Couldn’t remember your position on this device.");
    }
  }

  const reviewMessage = finishedElsewhere
    ? "This shoot was finished elsewhere. Review your saved scores."
    : legacy ? "Review your earlier scores before continuing." : error;
  const warning = saveError || reviewMessage ||
    (snapshot === null && "Couldn’t check your scores. Finish and exit are disabled.");
  const canGoPrevious = currentStation - 1 > 0;
  const canGoNext = currentStation < shoot.totalStations;

  return (
    <Theme
      accentColor="green"
      grayColor="olive"
      radius="small"
      panelBackground="solid"
      style={scorebookTheme}
      className="flex min-h-dvh flex-col bg-background text-foreground"
    >
      <ScorebookHeader
        rightSlot={
          <OptionsDropdown shoot={shoot} disableExit={disableExit} />
        }
      />
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-5 px-5 pt-6 pb-28 sm:px-8 sm:pt-8">
        <div>
          <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <p>{shoot.clubData?.name}</p>
            <p>
              {shoot.stationCompletionCounts[currentStation - 1] ?? 0}/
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
                {selectedParticipant.getParticipantLabel()}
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
          disabled={disabled}
          onSelect={id => changePosition(currentStation, id)}
          participants={participants}
          selectedParticipantId={selectedParticipant?.id ?? null}
        />

        {waiting && <p role="status" className="text-center text-sm">Waiting for scoring in another tab…</p>}
        {!localId && (
          <p role="status" className="text-center text-sm text-muted-foreground">
            {shoot.completed || shoot.createdBy !== currentUser.id
              ? "This scorecard is read-only."
              : "Scoring unavailable. This online copy may be missing unsynced scores."}
          </p>
        )}
        {warning && <p role="alert" className="text-center text-sm text-red-800">{warning}</p>}
        {localId && snapshot?.pending && reviewMessage && (
          <ScoreRecovery shootId={localId} userId={currentUser.id} />
        )}
        {offline && !canReopen && (
          <p role="status" className="text-center text-sm">Keep this page open while offline.</p>
        )}

        <div>
          <ScorePanel
            currentScore={currentScore}
            disabled={scoringDisabled}
            onClear={() => handleSetScore(null)}
            onSetScore={handleSetScore}
            selectedParticipantUser={selectedParticipant}
            clubId={shoot.clubId}
          />
        </div>

        {currentStation === shoot.totalStations && (
          <div className="justify-center flex flex-col mx-4 my-2">
            {shoot.remainingScoreCount > 0 && (
              <p className="text-xs text-red-700 mb-2 text-center">
                You have {shoot.remainingScoreCount} scores left to track. Are
                you sure you want to finish the shoot?
              </p>
            )}
            {offline && (
              <p role="status" className="mb-2 text-center text-sm">Reconnect to finish your shoot.</p>
            )}
            <ExitDialog
              isShootFinished={true}
              disableSave={disableExit}
              shoot={shoot}
              triggerComponent={
                <Button
                  size="3"
                  className="min-h-12! bg-primary! bg-none! text-white! shadow-none!"
                  style={{ width: "100%" }}
                  disabled={disableExit}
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
        canGoNext={canGoNext}
        canGoPrevious={canGoPrevious}
        currentStation={currentStation}
        disabled={disabled}
        onStationChange={next => changePosition(next, null)}
        participantCount={participantCount}
        stationCompletionCounts={shoot.stationCompletionCounts}
        totalStations={shoot.totalStations}
      />
    </Theme>
  );
}
