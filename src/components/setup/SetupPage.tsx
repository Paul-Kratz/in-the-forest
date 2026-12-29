"use client";

import { ACTIVE_SHOOT_COOKIE } from "@/lib/runtimeConfig";
import { CLUBS, getClubPegColors } from "@/clubs";
import { getRegisteredParticipantDisplayName } from "@/lib/participantDisplay";
import type { IUser, ShootParticipantInput } from "@/models";
import { Button } from "@radix-ui/themes";
import { ArrowRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useSession } from "next-auth/react";
import Cookies from "js-cookie";
import { AddUsernameDialog } from "./AddUsernameDialog";
import { ForestLoader } from "@/components/shared/ForestLoader";
import {
  ParticipantsCard,
  type SetupArcher,
  type SetupParticipant,
} from "./ParticipantsCard";
import { ClubSelectorCard } from "./ClubSelectorCard";
import { oswald } from "@/fonts/oswald";
import { ScorebookHeader } from "@/components/navigation/ScorebookHeader";
import { localDb } from "@/offline/storage";
import { getLocalShoot } from "@/offline/scoreQueue";
import { ScoreRecovery } from "@/components/shared/ScoreRecovery";
import { useScoringAccess } from "@/offline/useScoringAccess";
import { useScoreSync } from "@/offline/useScoreSync";

type SetupPageProps = {
  activeShootId?: string;
  users: SetupArcher[];
  companions?: SetupArcher[];
  currentUser: Pick<IUser, "id" | "name" | "email">;
};

export function SetupPage({
  activeShootId,
  users,
  companions = [],
  currentUser,
}: SetupPageProps) {
  const [selectedClub, setSelectedClub] = useState("carrowmore");
  const [myPeg, setMyPeg] = useState(getClubPegColors(CLUBS.carrowmore)[0]);
  const [others, setOthers] = useState<SetupParticipant[]>([]);
  const participants = [
    {
      id: currentUser.id,
      name: getRegisteredParticipantDisplayName(currentUser, true),
      isGuest: false,
      pegColor: myPeg,
    },
    ...others,
  ];
  const [isCreatingShoot, setIsCreatingShoot] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const router = useRouter();
  const pendingShoot = useLiveQuery(async () => {
    try {
      const pending = await localDb.pendingScores.get({ userId: currentUser.id });
      const shootId = pending?.shootId;
      if (!shootId) return null;
      return { id: shootId, local: await getLocalShoot(shootId, currentUser.id) };
    } catch {
      return null;
    }
  }, [currentUser.id], null);
  const hasPendingScores = Boolean(pendingShoot);
  const { data: session } = useSession();
  const hasAccess = useScoringAccess(currentUser.id, session?.expires);
  const authenticated = session?.user?.id === currentUser.id && hasAccess;
  const syncId = authenticated && pendingShoot?.local?.syncVersion === 1 ? pendingShoot.id : undefined;
  const { error } = useScoreSync(syncId, currentUser.id, "background");
  const needsRecovery = pendingShoot && (!pendingShoot.local?.syncVersion || error);
  const resumeShootId = pendingShoot?.id ?? activeShootId;

  const canStartShoot = Boolean(currentUser?.id) && !isCreatingShoot && !hasPendingScores;
  const pegColors = getClubPegColors(CLUBS[selectedClub]);

  const handleClubChange = (clubId: string) => {
    const nextPegColors = getClubPegColors(CLUBS[clubId]);
    const keepSupportedPeg = (color: string) =>
      nextPegColors.includes(color) ? color : nextPegColors[0];

    setSelectedClub(clubId);
    setMyPeg(keepSupportedPeg);
    setOthers(archers =>
      archers.map(archer => ({ ...archer, pegColor: keepSupportedPeg(archer.pegColor) })),
    );
  };

  const handleUpdateParticipantPegColor = (
    participantId: string,
    pegColor: string,
  ) => {
    if (participantId === currentUser.id) return setMyPeg(pegColor);
    setOthers(archers =>
      archers.map(archer => archer.id === participantId ? { ...archer, pegColor } : archer),
    );
  };

  const createNewShoot = async () => {
    if (isCreatingShoot || hasPendingScores) {
      return;
    }

    try {
      const pending = await localDb.pendingScores.where("userId").equals(currentUser.id).count();
      if (pending > 0) return;
    } catch {
      // Storage may be unavailable; online shoot creation remains available.
    }

    setIsCreatingShoot(true);
    setCreateError(null);
    const shootParticipants: ShootParticipantInput[] = participants.map(
      ({ id, isGuest, name, pegColor }) =>
        isGuest ? { guestName: name, pegColor } : { userId: id, pegColor },
    );
    const body = {
      clubId: selectedClub,
      participants: shootParticipants,
    };

    try {
      const response = await fetch("/api/shoot", {
        method: "post",
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        throw new Error("Failed to create shoot");
      }

      const { id }: { id: string } = await response.json();

      Cookies.set(ACTIVE_SHOOT_COOKIE, id);

      router.push(`/shoot/${id}/1`);
    } catch {
      setCreateError(
        "The shoot couldn’t be started. Check your connection and try again.",
      );
    } finally {
      setIsCreatingShoot(false);
    }
  };

  return (
    <div className="flex min-h-(--app-viewport-height,100dvh) flex-col bg-background text-foreground">
      <ScorebookHeader />
      <main
        className={`mx-auto w-full max-w-2xl flex-1 px-5 pt-8 ${createError ? "pb-44" : "pb-28"} sm:flex-none sm:px-8 sm:pt-12 sm:pb-8 keyboard:pb-8`}
      >
        <div className="mb-8">
          <h1
            className={`${oswald.className} text-4xl leading-tight font-normal`}
          >
            New shoot
          </h1>
          <p className="mt-2 text-muted-foreground">
            Choose a club and who’s shooting.
          </p>
        </div>

        {/* Resume a previous active shoot */}
        {resumeShootId && (
          <section className="mb-8 border-l-2 border-primary pl-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-semibold">Active shoot</h2>
                <p className="text-sm text-muted-foreground">
                  {needsRecovery ? "Review your saved scores before starting a new shoot."
                    : hasPendingScores ? "Your scores need to sync before starting a new shoot."
                    : "Continue scoring your current round."}
                </p>
              </div>
              <Button
                variant="outline"
                size="3"
                className="min-h-11!"
                onClick={async () => {
                  const local = pendingShoot?.local ?? await getLocalShoot(resumeShootId, currentUser.id).catch(() => undefined);
                  router.push(`/shoot/${resumeShootId}/${local?.currentStation ?? 1}`);
                }}
                disabled={isCreatingShoot}
              >
                Resume Shoot
              </Button>
            </div>
            {needsRecovery && <ScoreRecovery shootId={pendingShoot.id} userId={currentUser.id} />}
          </section>
        )}

        <div className="space-y-5">
          <ClubSelectorCard
            disabled={isCreatingShoot}
            selectedClub={selectedClub}
            onClubChange={handleClubChange}
          />

          <ParticipantsCard
            currentUserId={currentUser.id}
            disabled={isCreatingShoot}
            onAddParticipant={(participant) =>
              setOthers(archers => [
                ...archers,
                { ...participant, pegColor: pegColors[0] },
              ])
            }
            onUpdateParticipantPegColor={handleUpdateParticipantPegColor}
            onRemoveParticipant={id => setOthers(archers => archers.filter(a => a.id !== id))}
            participants={participants}
            users={users}
            companions={companions}
            pegColors={pegColors}
          />
        </div>
        {!currentUser.name && <AddUsernameDialog />}
      </main>
      <footer className="keyboard:hidden fixed inset-x-0 bottom-0 z-10 border-t border-border bg-background px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:static sm:border-0 sm:px-8 sm:pt-0 sm:pb-12">
        <div className="mx-auto max-w-2xl sm:px-8">
          {createError && (
            <p role="alert" className="mb-3 text-sm leading-relaxed text-red-800">
              {createError}
            </p>
          )}
          <Button
            type="button"
            onClick={createNewShoot}
            disabled={!canStartShoot}
            size="4"
            className="w-full! min-h-12! bg-primary! bg-none! font-semibold! text-white! shadow-none! hover:bg-(--deep-forest-green)! disabled:bg-muted! disabled:text-muted-foreground!"
          >
            {isCreatingShoot ? (
              <ForestLoader label="Starting shoot" size="sm" tone="light" />
            ) : (
              <>
                Start Shoot
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </>
            )}
          </Button>
        </div>
      </footer>
    </div>
  );
}
