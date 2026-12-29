import { shoots } from "@/db/schema";
import { db } from "@/db/client";
import { eq } from "drizzle-orm";
import { lockOwnedShoot } from "./lockOwnedShoot";

export const updateShoot = async ({
  shootId,
  userId,
  notes,
  completed,
  expectedVersion,
}: {
  shootId: string;
  userId: string;
  notes?: string | null;
  completed?: boolean;
  expectedVersion: number;
}) => {
  return db.transaction(async (tx) => {
    const shoot = await lockOwnedShoot(tx, shootId, userId);
    if (!shoot) return "not-found" as const;
    if (shoot.version !== expectedVersion) return "conflict" as const;

    const now = new Date();
    await tx
      .update(shoots)
      .set({
        notes,
        completed,
        completedAt: completed === undefined ? undefined : completed ? now : null,
        updatedAt: now,
        version: shoot.version + 1,
        lastMutationId: null,
      })
      .where(eq(shoots.id, shoot.id));

    return "updated" as const;
  });
};
