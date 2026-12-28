import type { localDb, PendingScore } from "@/db/localDb";

export type ScoreRequest = Omit<PendingScore, "id" | "userId"> & {
  expectedVersion: number;
};
type Receipt = { mutationId: string; version: number };

export async function syncNextScore(
  db: typeof localDb,
  shootId: string,
  userId: string,
  send: (request: ScoreRequest) => Promise<Receipt>,
) {
  const { shoots, pendingScores } = db;
  const key = shootId.toLowerCase();

  async function readHead() {
    // Equal shootId entries are ordered by their auto-incrementing primary key.
    const row = await pendingScores.where("shootId").equals(key).first();
    if (!row) return;

    const { id, userId: owner, ...edit } = row;
    const local = await shoots.get(key);
    if (
      id == null ||
      owner !== userId ||
      local?.userId !== userId ||
      local.syncVersion !== 1 ||
      local.shoot.createdBy !== userId ||
      local.shoot.completed
    ) {
      throw new Error("No active shoot for this user.");
    }
    const version = local.shoot.__v;
    if (!Number.isSafeInteger(version) || version < 0 ||
        (edit.expectedVersion !== undefined && edit.expectedVersion !== version)) {
      throw new Error("Score version conflict.");
    }
    return { id, edit, version };
  }

  const prepared = await db.transaction(
    "rw",
    shoots,
    pendingScores,
    async () => {
      const head = await readHead();
      if (!head) return;

      const { id, edit, version } = head;
      if (edit.expectedVersion === undefined) {
        await pendingScores.update(id, { expectedVersion: version });
      }
      return { id, request: { ...edit, expectedVersion: version } };
    },
  );
  if (!prepared) return false;

  // Keep the network wait outside IndexedDB so scoring can continue.
  const { id, request } = prepared;
  const receipt = await send(request);
  if (
    receipt.mutationId !== request.mutationId ||
    receipt.version !== request.expectedVersion + 1
  ) {
    throw new Error("Unexpected score confirmation.");
  }

  await db.transaction("rw", shoots, pendingScores, async () => {
    const head = await readHead();
    if (
      head?.id !== id ||
      head.edit.mutationId !== request.mutationId ||
      head.edit.expectedVersion !== request.expectedVersion
    ) {
      throw new Error("Pending score changed during sync.");
    }
    await shoots.update(key, { "shoot.__v": receipt.version });
    await pendingScores.delete(id);
  });
  return true;
}
