import { CLUBS, getClubPegColors } from "@/clubs";
import { scoringFormats, shoots, users } from "@/db/schema";
import { formatResponse } from "./formatResponse";
import {
  buildShootRoster,
  prepareParticipants,
  validateRegisteredParticipants,
} from "./shootParticipantInput";
import { db } from "@/db/client";
import type { IShoot, ShootParticipantInput } from "@/models";
import { asc, inArray, eq } from "drizzle-orm";
import { toParticipant, toShoot } from "./shootData";

export const createNewShoot = async ({
  userId,
  clubId,
  participants = [],
}: {
  userId: string;
  clubId: string;
  participants?: ShootParticipantInput[];
}) => {
  const clubData = CLUBS[clubId];

  if (!Object.hasOwn(CLUBS, clubId)) {
    throw new Error("Invalid clubId");
  }

  const participantsToAdd = prepareParticipants(
    userId,
    participants,
    getClubPegColors(clubData),
  );

  const { members, guestNames } = participantsToAdd;

  return db.transaction(async (tx) => {
    // Fetch clubs scoring format and save it to the shoot
    const [scoringFormat] = await tx
      .select()
      .from(scoringFormats)
      .where(eq(scoringFormats.id, clubData.formatId));

    const registeredUsers = await tx
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(inArray(users.id, [...members.keys()]))
      .orderBy(asc(users.id))
      .for("key share");

    validateRegisteredParticipants(userId, registeredUsers, members.size, guestNames);

    const now = new Date();
    const roster = buildShootRoster(
      participantsToAdd,
      scoringFormat.rules.defaultTargets,
      now.toISOString(),
    );

    const [shoot] = await tx
      .insert(shoots)
      .values({
        createdBy: userId,
        clubId,
        totalStations: scoringFormat.rules.defaultTargets,
        participants: roster,
        createdAt: now,
        updatedAt: now,
        scoringFormat,
      })
      .returning();

    return formatResponse<IShoot>(
      toShoot(
        shoot,
        roster.map((p) => toParticipant(p, p.userId)),
      ),
    );
  });
};
