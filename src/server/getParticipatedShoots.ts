import { formatResponseArray } from "./formatResponse";
import { limitShootScoreDetails } from "@/lib/shootScoreVisibility";
import type { IShoot } from "@/models";
import { hasParticipant, readShoots } from "./shootData";

export const getParticipatedShoots = async (userId: string) => {
  const participatedShoots = await readShoots(hasParticipant(userId));
  return formatResponseArray<IShoot>(participatedShoots).map((shoot) =>
    limitShootScoreDetails(shoot, userId),
  );
};
