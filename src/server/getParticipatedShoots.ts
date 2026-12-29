import { participants, shoots } from "@/db/schema";
import { formatResponseArray } from "./formatResponse";
import { limitShootScoreDetails } from "@/lib/shootScoreVisibility";
import { db } from "@/db/client";
import type { IShootDenormalized } from "@/models";
import { and, eq, exists } from "drizzle-orm";
import { readShoots } from "./shootData";

export const getParticipatedShoots = async (userId: string) => {
  const membership = db
    .select({ id: participants.id })
    .from(participants)
    .where(and(eq(participants.shootId, shoots.id), eq(participants.userId, userId)));
  const participatedShoots = await readShoots(exists(membership));
  return formatResponseArray<IShootDenormalized>(participatedShoots).map(
    (shoot) => limitShootScoreDetails(shoot, userId),
  );
};
