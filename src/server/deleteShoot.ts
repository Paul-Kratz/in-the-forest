import { shoots } from "@/db/schema";
import { db } from "@/db/client";
import { eq } from "drizzle-orm";
import { lockOwnedShoot } from "./lockOwnedShoot";

export async function deleteShoot({
  shootId,
  userId,
  expectedVersion,
}: {
  shootId: string;
  userId: string;
  expectedVersion: number;
}) {
  return db.transaction(async (tx) => {
    const shoot = await lockOwnedShoot(tx, shootId, userId);
    if (!shoot) return "not-found" as const;
    if (shoot.version !== expectedVersion) return "conflict" as const;

    await tx.delete(shoots).where(eq(shoots.id, shoot.id));
    return "deleted" as const;
  });
}
