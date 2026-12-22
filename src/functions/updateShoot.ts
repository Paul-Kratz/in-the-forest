import { shoots } from "@/db/schema";
import { db } from "@/lib/db";
import { eq } from "drizzle-orm";
import { lockOwnedShoot } from "./lockOwnedShoot";

export const updateShoot = async ({
  shootId,
  userId,
  notes,
  completed,
}: {
  shootId: string;
  userId: string;
  notes?: string;
  completed?: boolean;
}) => {
  return db.transaction(async (tx) => {
    const id = await lockOwnedShoot(tx, shootId, userId);
    const result = {
      acknowledged: true,
      matchedCount: 0,
      modifiedCount: 0,
      upsertedCount: 0,
      upsertedId: null,
    };
    if (!id) return result;

    const now = new Date();
    await tx
      .update(shoots)
      .set({
        notes,
        completed,
        completedAt: completed === undefined ? undefined : completed ? now : null,
        updatedAt: now,
      })
      .where(eq(shoots.id, id));

    return { ...result, matchedCount: 1, modifiedCount: 1 };
  });
};
