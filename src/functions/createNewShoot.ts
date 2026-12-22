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
  normalizePegColor,
  PARTICIPANT_IDENTITY_ERROR,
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

type GuestParticipant = {
  guestName: string;
  pegColor: string;
};

const normalizeParticipantInputs = ({
  userId,
  participants,
  defaultPegColor,
  allowedPegColors,
}: {
  userId: string;
  participants?: ShootParticipantInput[];
  defaultPegColor: string;
  allowedPegColors: string[];
}) => {
  const registeredParticipants = new Map<string, string>();
  const guestParticipants: GuestParticipant[] = [];

  if (participants) {
    participants.forEach((participant) => {
      const hasUserId =
        typeof participant.userId === "string" &&
        participant.userId.trim().length > 0;
      const hasGuestName =
        typeof participant.guestName === "string" &&
        participant.guestName.trim().length > 0;

      if (hasUserId === hasGuestName) {
        throw new Error(PARTICIPANT_IDENTITY_ERROR);
      }

      const pegColor = normalizePegColor({
        pegColor: participant.pegColor,
        defaultPegColor,
        allowedPegColors,
      });

      if (hasUserId) {
        registeredParticipants.set(participant.userId!.trim().toLowerCase(), pegColor);
        return;
      }

      guestParticipants.push({
        guestName: participant.guestName!.trim(),
        pegColor,
      });
    });
  }

  if (!registeredParticipants.has(userId)) {
    registeredParticipants.set(userId, defaultPegColor);
  }

  return {
    registeredParticipants: Array.from(
      registeredParticipants,
      ([registeredUserId, pegColor]) => ({
        userId: registeredUserId,
        pegColor,
      }),
    ),
    guestParticipants,
  };
};

export const createNewShoot = async ({
  userId,
  clubId,
  participants,
}: {
  userId: string;
  clubId: string;
  participants?: ShootParticipantInput[];
}) => {
  const clubData = CLUBS[clubId];

  if (!Object.hasOwn(CLUBS, clubId)) {
    throw new Error("Invalid clubId");
  }

  const allowedPegColors = getClubPegColors(clubData);
  const defaultPegColor = allowedPegColors[0];
  const { registeredParticipants, guestParticipants } =
    normalizeParticipantInputs({
      userId,
      participants,
      defaultPegColor,
      allowedPegColors,
    });

  const sanitizedGuestNames = guestParticipants.map(
    (participant) => participant.guestName,
  );

  if (sanitizedGuestNames.some((guestName) => !guestName)) {
    throw new Error("Guest names cannot be empty");
  }

  if (
    sanitizedGuestNames.some(
      (guestName) => guestName.length > MAX_GUEST_NAME_LENGTH,
    )
  ) {
    throw new Error(
      `Guest names must be ${MAX_GUEST_NAME_LENGTH} characters or fewer`,
    );
  }

  const uniqueGuestNames = Array.from(new Set(sanitizedGuestNames));
  const normalizedGuestNames = uniqueGuestNames.map(normalizeParticipantName);

  if (
    uniqueGuestNames.length !== sanitizedGuestNames.length ||
    new Set(normalizedGuestNames).size !== normalizedGuestNames.length
  ) {
    throw new Error("Guest names must be unique");
  }

  return db.transaction(async (tx) => {
    const registeredUsers = await tx
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(inArray(users.id, registeredParticipants.map((participant) => participant.userId)))
      .orderBy(asc(users.id))
      .for("key share");

    if (registeredUsers.length !== registeredParticipants.length) {
      throw new Error("One or more participant userIds do not exist");
    }

    const normalizedRegisteredLabels = new Set(
      registeredUsers.map((user) =>
        normalizeParticipantName(
          getRegisteredParticipantDisplayName(user, user.id === userId),
        ),
      ),
    );
    if (normalizedGuestNames.some((name) => normalizedRegisteredLabels.has(name))) {
      throw new Error(
        "Guest names cannot match selected registered participant names",
      );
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
      ...registeredParticipants.map(({ userId, pegColor }) => ({
        userId,
        guestName: null,
        guestNameNormalized: null,
        pegColor,
      })),
      ...guestParticipants.map(({ guestName, pegColor }) => ({
        userId: null,
        guestName,
        guestNameNormalized: normalizeParticipantName(guestName),
        pegColor,
      })),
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
