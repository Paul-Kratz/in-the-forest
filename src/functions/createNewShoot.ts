import { CLUBS, getClubPegColors } from "@/constants";
import {
  newId,
  participants as shootParticipants,
  scores,
  shoots,
  users,
} from "@/db/schema";
import { formatResponse } from "@/helpers/formatResponse";
import {
  participantPegColor,
  ShootValidationError,
} from "@/helpers/shootParticipantInput";
import {
  getRegisteredParticipantDisplayName,
  MAX_GUEST_NAME_LENGTH,
  normalizeParticipantName,
} from "@/helpers/participantDisplay";
import { db } from "@/lib/db";
import type { IShootDenormalized, ShootParticipantInput } from "@/models";
import { asc, inArray } from "drizzle-orm";
import { toParticipant, toShoot } from "./shootData";

// Limit the parameters in each statement while keeping the shoot atomic.
const INSERT_BATCH_SIZE = 1000;

function prepareParticipants(
  creatorId: string,
  participants: ShootParticipantInput[],
  pegColors: string[],
) {
  // A repeated member keeps their original position and latest peg.
  const members = new Map<string, string>();
  const guests: { guestName: string; guestNameNormalized: string; pegColor: string }[] = [];

  for (const input of participants) {
    const userId = typeof input.userId === "string" ? input.userId.trim() : "";
    const guestName = typeof input.guestName === "string" ? input.guestName.trim() : "";
    if (Boolean(userId) === Boolean(guestName)) {
      throw new ShootValidationError("Participants must have exactly one identity");
    }
    const pegColor = participantPegColor(input.pegColor, pegColors);
    if (!pegColor) {
      throw new ShootValidationError("Participant peg colors are not supported by the selected club");
    }
    if (userId) {
      members.set(userId.toLowerCase(), pegColor);
    } else {
      guests.push({ guestName, guestNameNormalized: normalizeParticipantName(guestName), pegColor });
    }
  }

  if (!members.has(creatorId)) members.set(creatorId, pegColors[0]);
  if (guests.some(g => g.guestName.length > MAX_GUEST_NAME_LENGTH)) {
    throw new ShootValidationError(`Guest names must be ${MAX_GUEST_NAME_LENGTH} characters or fewer`);
  }
  const guestNames = new Set(guests.map(g => g.guestNameNormalized));
  if (guestNames.size !== guests.length) {
    throw new ShootValidationError("Guest names must be unique");
  }
  return { members, guests, guestNames };
}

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

  const { members, guests, guestNames } = prepareParticipants(
    userId, participants, getClubPegColors(clubData),
  );

  return db.transaction(async (tx) => {
    const registeredUsers = await tx
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(inArray(users.id, [...members.keys()]))
      .orderBy(asc(users.id))
      .for("key share");

    if (registeredUsers.length !== members.size) {
      throw new ShootValidationError("One or more participant userIds do not exist");
    }

    for (const user of registeredUsers) {
      const label = getRegisteredParticipantDisplayName(user, user.id === userId);
      if (guestNames.has(normalizeParticipantName(label))) {
        throw new ShootValidationError("Guest names cannot match selected registered participant names");
      }
    }

    const now = new Date();
    const [shoot] = await tx
      .insert(shoots)
      .values({
        createdBy: userId,
        clubId,
        totalStations: clubData.totalStations,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    const participantRows = [
      ...Array.from(members, ([userId, pegColor]) => ({
        userId,
        guestName: null,
        guestNameNormalized: null,
        pegColor,
      })),
      ...guests.map(guest => ({ userId: null, ...guest })),
    ].map((participant, position) => ({
      ...participant,
      id: newId(),
      shootId: shoot.id,
      joinedAt: now,
      position,
    }));
    for (let offset = 0; offset < participantRows.length; offset += INSERT_BATCH_SIZE) {
      await tx.insert(shootParticipants).values(
        participantRows.slice(offset, offset + INSERT_BATCH_SIZE),
      );
    }

    const scoresByParticipant = participantRows.map(({ id }) =>
      Array.from({ length: clubData.totalStations }, (_, position) => ({
        id: newId(),
        participantId: id,
        roundNumber: position + 1,
        score: null,
        scoredAt: null,
        position,
      })),
    );
    const scoreRows = scoresByParticipant.flat();
    for (let offset = 0; offset < scoreRows.length; offset += INSERT_BATCH_SIZE) {
      await tx.insert(scores).values(scoreRows.slice(offset, offset + INSERT_BATCH_SIZE));
    }

    return formatResponse<IShootDenormalized>(
      toShoot(
        shoot,
        participantRows.map((participant, position) =>
          toParticipant(participant, participant.userId, scoresByParticipant[position]),
        ),
      ),
    );
  });
};
