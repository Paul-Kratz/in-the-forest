import { shoots } from "@/db/schema";
import { db } from "@/lib/db";
import { eq } from "drizzle-orm";
import { lockOwnedShoot } from "./lockOwnedShoot";

export async function deleteShoot({
  shootId,
  userId,
}: {
  shootId: string;
  userId: string;
}) {
  return db.transaction(async (tx) => {
    const id = await lockOwnedShoot(tx, shootId, userId);
    if (!id) return { acknowledged: true, deletedCount: 0 };

    await tx.delete(shoots).where(eq(shoots.id, id));
    return { acknowledged: true, deletedCount: 1 };
  });
}
