import { isEditableCard, localDb, type LocalShoot, type PendingScore } from "./storage";
import { applyScore } from "./applyScore";
import { scoreAt, stationAt, type IParticipant, type ScoreEdit } from "@/models";
import { firebaseEnabled } from "@/lib/runtimeConfig";
import { scoreRow } from "./scoreRows";

type LocalScoreInput = Omit<ScoreEdit, "createdAt"> & {
  shootId: string;
  userId: string;
};

export class ScoreQueueError extends Error {}

export async function hasLegacyScores(shootId: string) {
  return firebaseEnabled && !!await localDb.pendingScores.where({ shootId }).filter(edit => !edit.firestore).first();
}

export function hasPendingScores(scope: { shootId: string } | { userId: string }) {
  const { pendingScores } = localDb;
  // An explicit read waits for a score write that started in the same turn.
  return localDb.transaction("r", pendingScores, async () => Boolean(await pendingScores.get(scope)));
}

export const saveLocalShoot = (shoot: LocalShoot): Promise<LocalShoot> => {
  const { shoots, pendingScores } = localDb;

  return localDb.transaction("rw", shoots, pendingScores, async () => {
    const existing = await shoots.get(shoot.id);

    if (existing && existing.userId !== shoot.userId) {
      throw new Error("Shoot belongs to another user.");
    }

    if (existing?.syncVersion === 1 && existing.shoot.__v > shoot.shoot.__v) {
      return existing;
    }

    if (await hasPendingScores({ shootId: shoot.id })) {
      if (!existing) throw new Error("Missing local scorecard.");
      return existing;
    }

    // Preserve the scorer's position when refreshing the card.
    if (existing && existing.currentStation <= shoot.shoot.totalStations) {
      shoot = {
        ...shoot,
        currentStation: existing.currentStation,
        selectedParticipantId: existing.selectedParticipantId,
      };
    }
    await shoots.put(shoot);
    return shoot;
  });
};

export const getLocalShoot = async (shootId: string, userId: string) => {
  const shoot = await localDb.shoots.get(shootId);

  return shoot?.userId === userId ? shoot : undefined;
};

export function savePosition(
  shootId: string,
  userId: string,
  currentStation: number,
  selectedParticipantId: string | null,
) {
  return localDb.transaction("rw", localDb.shoots, async () => {
    const card = await localDb.shoots.get(shootId);
    if (!isEditableCard(card, userId)) throw new Error("Missing card");
    await localDb.shoots.update(shootId, {
      currentStation,
      selectedParticipantId,
    });
  });
}

function nextArcherId(
  participants: IParticipant[],
  currentId: string,
  station: number,
) {
  const current = participants.findIndex((p) => p.id === currentId);
  for (let offset = 0; offset < participants.length; offset++) {
    const next = participants[(current + offset) % participants.length];
    if (scoreAt(next, station) === null) return next.id;
  }
  return currentId;
}

export function saveLocalScore(input: LocalScoreInput) {
  const { shoots, pendingScores } = localDb;
  const edit: PendingScore = {
    ...input,
    shootId: input.shootId.toLowerCase(),
    createdAt: Date.now(),
    mutationId: crypto.randomUUID(),
  };
  const { shootId, userId, participantId, roundNumber, score } = edit;
  if (score !== null && !Number.isFinite(score)) throw new Error("Invalid score.");

  return localDb.transaction("rw", shoots, pendingScores, async () => {
    const local = await shoots.get(shootId);
    if (!isEditableCard(local, userId)) throw new Error("No active shoot available for this user.");

    const shoot = applyScore(local.shoot, edit);

    if (shoot === local.shoot) {
      throw new Error("Unknown participant or station.");
    }

    if (firebaseEnabled) {
      if (await hasLegacyScores(shootId)) throw new ScoreQueueError("Waiting for earlier scores to sync.");
      const station = (card: typeof shoot) => stationAt(card.participants.find(p => p.id === participantId), roundNumber);
      const before = station(local.shoot);
      const after = station(shoot);
      if (!before?.id || !after || !shoot.scoringFormat) throw new ScoreQueueError("Reopen this shoot online.");
      edit.firestore = { id: before.id, before: scoreRow(participantId, before), after: scoreRow(participantId, after) };
    }

    await shoots.put({
      ...local,
      shoot,
      currentStation: roundNumber,
      selectedParticipantId: nextArcherId(shoot.participants, participantId, roundNumber),
    });
    await pendingScores.add(edit);
  });
}
