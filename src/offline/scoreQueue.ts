import { localDb, type LocalShoot, type PendingScore } from "./storage";
import { applyScore } from "./applyScore";
import { scoreAt, type IParticipant } from "@/models";

type LocalScoreInput = Pick<
  PendingScore,
  "shootId" | "userId" | "participantId" | "roundNumber" | "score"
>;

export class ScoreQueueError extends Error {}
export class ScoringBusy extends ScoreQueueError {}

export function withOwnerLock<T>(
  userId: string,
  run: () => Promise<T>,
  signal?: AbortSignal,
) {
  return withLock(`archery-owner:${userId}`, run, signal);
}

export function withShootLock<T>(
  shootId: string,
  run: () => Promise<T>,
  signal?: AbortSignal,
) {
  return withLock(`archery-score:${shootId.toLowerCase()}`, run, signal);
}

async function withLock<T>(
  name: string,
  run: () => Promise<T>,
  signal?: AbortSignal,
) {
  if (!navigator.locks) {
    throw new ScoreQueueError(
      "Open this shoot in a browser that supports Web Locks.",
    );
  }
  return navigator.locks.request(
    name,
    signal ? { signal } : { ifAvailable: true },
    (lock) => {
      if (!lock)
        throw new ScoringBusy(
          "Scoring is open in another tab. Close it and reload.",
        );
      return run();
    },
  );
}

export const hasPendingScores = async (shootId: string) =>
  Boolean(await localDb.pendingScores.get({ shootId: shootId.toLowerCase() }));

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

    if (await hasPendingScores(shoot.id)) {
      if (!existing) throw new Error("Missing local scorecard.");
      return existing;
    }

    // A GET in a second tab must not change the active scorer's position.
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
    const card = await getLocalShoot(shootId, userId);
    if (!card || card.shoot.completed || card.shoot.createdBy !== userId)
      throw new Error("Missing card");
    await localDb.shoots.update(shootId, {
      currentStation,
      selectedParticipantId,
    });
  });
}

export async function checkOtherShoots(shootId: string, userId: string) {
  const other = await localDb.pendingScores
    .where("userId")
    .equals(userId)
    .and((edit) => edit.shootId !== shootId)
    .first();
  if (other)
    throw new ScoreQueueError("Sync the other shoot on this device first.");
}

function nextArcherId(
  participants: IParticipant[],
  currentId: string,
  station: number,
) {
  const current = participants.findIndex((p) => p.id === currentId);
  for (let offset = 1; offset < participants.length; offset++) {
    const next = participants[(current + offset) % participants.length];
    if (scoreAt(next, station) === null) return next.id;
  }
  return currentId;
}

export function saveLocalScore(input: LocalScoreInput) {
  const { shoots, pendingScores } = localDb;
  const { userId, participantId, roundNumber, score } = input;
  const shootId = input.shootId.toLowerCase();

  if (score !== null && !Number.isFinite(score)) {
    throw new Error("Invalid score.");
  }

  const edit = {
    shootId,
    userId,
    participantId,
    roundNumber,
    score,
    mutationId: crypto.randomUUID(),
    createdAt: Date.now(),
  };

  return localDb.transaction("rw", shoots, pendingScores, async () => {
    const local = await getLocalShoot(shootId, userId);

    if (
      local?.syncVersion !== 1 ||
      local.shoot.createdBy !== userId ||
      local.shoot.completed
    ) {
      throw new Error("No active shoot available for this user.");
    }

    await checkOtherShoots(shootId, userId);
    const shoot = applyScore(local.shoot, edit);

    if (shoot === local.shoot) {
      throw new Error("Unknown participant or station.");
    }

    await shoots.put({
      ...local,
      shoot,
      currentStation: roundNumber,
      selectedParticipantId:
        score === null
          ? participantId
          : nextArcherId(shoot.participants, participantId, roundNumber),
    });
    await pendingScores.add(edit);
  });
}
