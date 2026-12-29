import { isValidObjectId } from "@/helpers/isValidObjectId";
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
  const member = typeof userId === "string" && isValidObjectId(userId);
  const guest = typeof guestName === "string" && guestName.trim() !== "";
  return member !== guest && participantPegColor(pegColor, allowedPegColors) !== null;
}
