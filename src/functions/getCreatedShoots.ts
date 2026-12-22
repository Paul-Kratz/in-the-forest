import { shoots } from "@/db/schema";
import { formatResponseArray } from "@/helpers/formatResponse";
import type { IShootDenormalized } from "@/models";
import { eq } from "drizzle-orm";
import { readShoots } from "./shootData";

export const getCreatedShoots = async (userId: string) => {
  const createdShoots = await readShoots(eq(shoots.createdBy, userId));
  return formatResponseArray<IShootDenormalized>(createdShoots);
};
