import { firebaseEnabled } from "@/lib/runtimeConfig";
import { isValidObjectId } from "@/lib/isValidObjectId";
import { newId } from "@/lib/newId";
import {
  getRegisteredParticipantDisplayName,
  MAX_GUEST_NAME_LENGTH,
  normalizeParticipantName,
} from "@/lib/participantDisplay";
import type { ShootParticipantInput } from "@/models";

export class ShootValidationError extends Error {}

export function participantPegColor(value: unknown, allowed: string[]) {
  if (value == null) return allowed[0];
  if (typeof value !== "string") return null;
  const color = value.trim() || allowed[0];
  return allowed.includes(color) ? color : null;
}

export function isShootParticipantInput(
  participant: unknown,
  allowedPegColors: string[],
): participant is ShootParticipantInput {
  if (!participant || typeof participant !== "object") return false;

  const { userId, guestName, pegColor } = participant as ShootParticipantInput;
  const member = typeof userId === "string" && (
    firebaseEnabled
      ? isFirebaseUserId(userId)
      : isValidObjectId(userId)
  );
  const guest = typeof guestName === "string" && guestName.trim() !== "";
  return member !== guest && participantPegColor(pegColor, allowedPegColors) !== null;
}

function isFirebaseUserId(value: string) {
  // The exact UID is used as a single Firestore document ID.
  return value.trim() !== "" && value.length <= 128 &&
    !value.includes("/") && value !== "." && value !== ".." &&
    !/^__[\s\S]*__$/.test(value);
}

export function prepareParticipants(
  creatorId: string,
  participants: ShootParticipantInput[],
  pegColors: string[],
  preserveUserIds = false,
) {
  // A repeated member keeps their original position and latest peg.
  const members = new Map<string, string>();
  const guests: {
    guestName: string;
    guestNameNormalized: string;
    pegColor: string;
  }[] = [];

  for (const input of participants) {
    const userId = typeof input.userId === "string" ? input.userId : "";
    const guestName =
      typeof input.guestName === "string" ? input.guestName.trim() : "";
    if (Boolean(userId.trim()) === Boolean(guestName)) {
      throw new ShootValidationError(
        "Participants must have exactly one identity",
      );
    }
    const pegColor = participantPegColor(input.pegColor, pegColors);
    if (!pegColor) {
      throw new ShootValidationError(
        "Participant peg colors are not supported by the selected club",
      );
    }
    if (userId.trim()) {
      if (preserveUserIds && !isFirebaseUserId(userId)) {
        throw new ShootValidationError("Invalid participant userId");
      }
      members.set(preserveUserIds ? userId : userId.trim().toLowerCase(), pegColor);
    } else {
      guests.push({
        guestName,
        guestNameNormalized: normalizeParticipantName(guestName),
        pegColor,
      });
    }
  }

  if (!members.has(creatorId)) members.set(creatorId, pegColors[0]);
  if (guests.some(({ guestName }) => guestName.length > MAX_GUEST_NAME_LENGTH)) {
    throw new ShootValidationError(
      `Guest names must be ${MAX_GUEST_NAME_LENGTH} characters or fewer`,
    );
  }
  const guestNames = new Set(guests.map(({ guestNameNormalized }) => guestNameNormalized));
  if (guestNames.size !== guests.length) {
    throw new ShootValidationError("Guest names must be unique");
  }
  return { members, guests, guestNames };
}

export function validateRegisteredParticipants(
  creatorId: string,
  registeredUsers: { id: string; name: string | null; email: string | null }[],
  memberCount: number,
  guestNames: Set<string>,
) {
  if (registeredUsers.length !== memberCount) {
    throw new ShootValidationError(
      "One or more participant userIds do not exist",
    );
  }

  for (const user of registeredUsers) {
    const label = getRegisteredParticipantDisplayName(user, user.id === creatorId);
    if (guestNames.has(normalizeParticipantName(label))) {
      throw new ShootValidationError(
        "Guest names cannot match selected registered participant names",
      );
    }
  }
}

export function buildShootRoster(
  { members, guests }: ReturnType<typeof prepareParticipants>,
  totalStations: number,
  joinedAt: string,
) {
  const ids = new Set<string>();
  function cardId() {
    const id = newId();
    if (ids.has(id)) throw new Error("Duplicate scorecard ID");
    ids.add(id);
    return id;
  }

  return [
    ...Array.from(members, ([userId, pegColor]) => ({
      userId,
      guestName: null,
      guestNameNormalized: null,
      pegColor,
    })),
    ...guests.map((guest) => ({ userId: null, ...guest })),
  ].map((participant) => ({
    ...participant,
    id: cardId(),
    joinedAt,
    scores: Array.from({ length: totalStations }, (_, index) => ({
      id: cardId(),
      roundNumber: index + 1,
      score: null,
      scoredAt: null,
    })),
  }));
}
