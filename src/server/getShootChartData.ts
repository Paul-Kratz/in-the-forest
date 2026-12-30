import { shoots } from "@/db/schema";
import { formatResponseArray } from "./formatResponse";
import { db } from "@/db/client";
import type { IShootChartData } from "@/models";
import { asc } from "drizzle-orm";
import { hasParticipant, toParticipant } from "./shootData";

export const getShootChartData = async (userId: string) => {
  const rows = await db.select().from(shoots)
    .where(hasParticipant(userId))
    .orderBy(asc(shoots.createdAt), asc(shoots.id));

  return formatResponseArray<IShootChartData>(
    rows.map(({ id, clubId, createdAt, completed, totalStations, participants }) => {
      const archer = participants.find(p => p.userId === userId)!;
      return {
        id, clubId, createdAt, completed, totalStations,
        participant: toParticipant(archer, userId),
      };
    }),
  );
};
