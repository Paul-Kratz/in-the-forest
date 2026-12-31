import { localDb, type PendingScore } from "./storage";
import { participantView, type IShoot } from "@/models";
import { applyScore } from "./applyScore";
import { ScoreQueueError, withShootLock } from "./scoreQueue";
import { forgetOfflineShoot } from "./offlineAccess";

type RecoveryAction = "replay" | "discard" | "export";

type ReviewRow = {
  participant: string;
  participantId: string;
  station: number;
  localScore: number | null;
  serverScore: number | null | undefined;
  enteredAt: number;
};

export type ScoreReview = {
  shootId: string;
  userId: string;
  pending: PendingScore[];
  serverVersion: number | null;
  serverStatus: "active" | "completed" | "deleted";
  rows: ReviewRow[];
};

async function fetchOwnedShoot(
  shootId: string,
  userId: string,
  signal?: AbortSignal,
) {
  const timeout = AbortSignal.timeout(15_000);
  const options = {
    cache: "no-store",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  } satisfies RequestInit;
  const response = await fetch(
    `/api/shoot/${encodeURIComponent(shootId)}`,
    options,
  );
  const requireOwner = new ScoreQueueError(
    "Sign in as the shoot owner to review scores.",
  );

  if (response.status === 404) {
    const session = await fetch("/api/auth/session", options);
    if (!session.ok || (await session.json())?.user?.id !== userId)
      throw requireOwner;
    return null;
  }
  if ([401, 403].includes(response.status)) throw requireOwner;
  if (!response.ok)
    throw new ScoreQueueError(
      "Couldn’t load the shoot. Try again when you’re online.",
    );
  if (response.headers.get("X-Score-Sync") !== "1") throw requireOwner;
  const shoot: IShoot = await response.json();
  if (shoot.id !== shootId || shoot.createdBy !== userId) throw requireOwner;
  if (!Number.isSafeInteger(shoot.__v) || shoot.__v < 0) {
    throw new ScoreQueueError("Couldn’t check the server scores. Try again.");
  }
  return shoot;
}

async function readPendingCard(shootId: string, userId: string) {
  const local = await localDb.shoots.get(shootId);
  const pending = await localDb.pendingScores
    .where("shootId")
    .equals(shootId)
    .toArray();
  if (!pending.length)
    throw new ScoreQueueError("There are no pending scores for this shoot.");
  if (
    local?.userId !== userId ||
    local.shoot.createdBy !== userId ||
    pending.some((edit) => edit.userId !== userId)
  ) {
    throw new ScoreQueueError(
      "Couldn’t verify who owns these scores on this device.",
    );
  }
  return { local, pending };
}

export function reviewPendingScores(
  shootId: string,
  userId: string,
  signal?: AbortSignal,
): Promise<ScoreReview> {
  const key = shootId.toLowerCase();
  return withShootLock(key, async () => {
    const server = await fetchOwnedShoot(key, userId, signal);
    const { local, pending } = await localDb.transaction(
      "r",
      localDb.shoots,
      localDb.pendingScores,
      () => readPendingCard(key, userId),
    );
    signal?.throwIfAborted();
    const labels = new Map(
      local.shoot.participants.map((p) => [
        p.id,
        participantView(p, userId).label,
      ]),
    );
    return {
      shootId: key,
      userId,
      pending,
      serverVersion: server?.__v ?? null,
      serverStatus: !server
        ? "deleted"
        : server.completed
          ? "completed"
          : "active",
      rows: pending.map((edit) => ({
        participant: labels.get(edit.participantId) ?? edit.participantId,
        participantId: edit.participantId,
        station: edit.roundNumber,
        localScore: edit.score,
        serverScore: server?.participants
          .find((participant) => participant.id === edit.participantId)
          ?.scores.find((score) => score.roundNumber === edit.roundNumber)
          ?.score,
        enteredAt: edit.createdAt,
      })),
    };
  });
}

function isSameEdit(edit: PendingScore, reviewed: PendingScore) {
  return (
    edit.id === reviewed.id &&
    edit.mutationId === reviewed.mutationId &&
    edit.userId === reviewed.userId &&
    edit.shootId === reviewed.shootId &&
    edit.participantId === reviewed.participantId &&
    edit.roundNumber === reviewed.roundNumber &&
    edit.score === reviewed.score &&
    edit.createdAt === reviewed.createdAt &&
    edit.expectedVersion === reviewed.expectedVersion
  );
}

export function resolvePendingScores(
  review: ScoreReview,
  action: RecoveryAction,
  signal?: AbortSignal,
) {
  const { shootId, userId } = review;
  const { shoots, pendingScores } = localDb;
  return withShootLock(shootId, async () => {
    const server = await fetchOwnedShoot(shootId, userId, signal);
    const data = await localDb.transaction(
      action === "export" ? "r" : "rw",
      shoots,
      pendingScores,
      async () => {
        const { local, pending } = await readPendingCard(shootId, userId);
        signal?.throwIfAborted();
        if (
          pending.length !== review.pending.length ||
          pending.some(
            (edit, index) => !isSameEdit(edit, review.pending[index]),
          )
        ) {
          throw new ScoreQueueError(
            "Your saved scores changed. Review them again.",
          );
        }

        if (action === "export") {
          return JSON.stringify(
            {
              shootId,
              serverVersion: review.serverVersion,
              serverStatus: review.serverStatus,
              pendingScores: review.rows,
            },
            null,
            2,
          );
        }

        const queue = pendingScores.where("shootId").equals(shootId);
        if (action === "discard") {
          await queue.delete();
          await shoots.delete(shootId);
          return;
        }

        if (
          !server ||
          server.completed ||
          review.serverStatus !== "active" ||
          server.__v !== review.serverVersion
        ) {
          throw new ScoreQueueError(
            "The shoot changed since your review. Review the scores again.",
          );
        }

        let shoot = server;
        const replacement = pending.map(
          ({ participantId, roundNumber, score, createdAt }, index) => {
            const edit = { participantId, roundNumber, score, createdAt };
            const updated = applyScore(shoot, edit);
            if (updated === shoot) {
              throw new ScoreQueueError(
                "An archer or station is missing online. You can export your scores.",
              );
            }
            shoot = updated;
            return {
              ...edit,
              shootId,
              userId,
              mutationId: crypto.randomUUID(),
              ...(index === 0 && { expectedVersion: server.__v }),
            };
          },
        );

        await queue.delete();
        await pendingScores.bulkAdd(replacement);
        await shoots.put({
          id: shootId,
          userId,
          shoot,
          currentStation: Math.min(local.currentStation, shoot.totalStations),
          selectedParticipantId: shoot.participants.some(
            (p) => p.id === local.selectedParticipantId,
          )
            ? local.selectedParticipantId
            : null,
          syncVersion: 1,
        });
      },
    );
    if (action === "discard") forgetOfflineShoot(shootId);
    return data;
  });
}
