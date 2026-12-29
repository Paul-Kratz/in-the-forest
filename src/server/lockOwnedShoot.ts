import { shoots, users } from "@/db/schema";
import type { db } from "@/db/client";
import { and, eq } from "drizzle-orm";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function lockOwnedShoot(
  tx: Transaction,
  shootId: string,
  userId: string,
) {
  // Account deletion locks the user first, then any affected shoots.
  const [user] = await tx
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, userId))
    .for("key share");

  if (!user) return null;

  const [shoot] = await tx
    .select({
      id: shoots.id,
      version: shoots.version,
      completed: shoots.completed,
      totalStations: shoots.totalStations,
      lastMutationId: shoots.lastMutationId,
    })
    .from(shoots)
    .where(and(eq(shoots.id, shootId.toLowerCase()), eq(shoots.createdBy, userId)))
    .for("update");

  return shoot ?? null;
}
