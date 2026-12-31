import { shoots } from "@/db/schema";
import { db } from "@/db/client";
import { formatResponse } from "./formatResponse";
import { isValidObjectId } from "@/lib/isValidObjectId";
import { limitShootScoreDetails } from "@/lib/shootScoreVisibility";
import type { IShoot } from "@/models";
import { and, eq } from "drizzle-orm";
import { readShoots } from "./shootData";

export async function getResumableShootId(
  shootId: string,
  userId: string,
): Promise<string | undefined> {
  if (!isValidObjectId(shootId)) return undefined;

  const [shoot] = await db
    .select({ id: shoots.id })
    .from(shoots)
    .where(
      and(
        eq(shoots.id, shootId.toLowerCase()),
        eq(shoots.createdBy, userId),
        eq(shoots.completed, false),
      ),
    );
  return shoot?.id;
}

export const getShootWithAccess = async ({
  shootId,
  userId,
}: {
  shootId: string;
  userId: string;
}): Promise<"not-found" | "forbidden" | IShoot> => {
  const [shoot] = await readShoots(eq(shoots.id, shootId.toLowerCase()));
  if (!shoot) return "not-found";

  if (
    shoot.createdBy !== userId &&
    !shoot.participants.some(({ user }) => user?.id === userId)
  ) {
    return "forbidden";
  }

  return limitShootScoreDetails(formatResponse<IShoot>(shoot), userId);
};
