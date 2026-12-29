import type { IDenormalizedParticipant, IShootDenormalized } from "@/models";

export function isParticipantUser({ user, guestName }: IDenormalizedParticipant, userId: string) {
  return !guestName?.trim() && (typeof user === "string" ? user : user?.id) === userId;
}

// Apply only to read responses, never to the data used for score updates.
export function limitShootScoreDetails<T extends IShootDenormalized>(shoot: T, viewerId: string): T {
  if (shoot.createdBy === viewerId) return shoot;
  return {
    ...shoot,
    participants: shoot.participants.map(participant =>
      isParticipantUser(participant, viewerId)
        ? participant
        : { ...participant, scores: [], scoreDetailsVisible: false },
    ),
  };
}
