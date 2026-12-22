import type { IDenormalizedParticipant, IShootDenormalized } from "@/models";

function participantUserId(user: IDenormalizedParticipant["user"]) {
  if (!user) return null;
  if (typeof user === "string") return user;
  return user.id ?? null;
}

// Apply only to read responses, never to the data used for score updates.
export function limitShootScoreDetails<T extends IShootDenormalized>(shoot: T, viewerId: string): T {
  if (shoot.createdBy === viewerId) return shoot;
  return {
    ...shoot,
    participants: shoot.participants.map(participant =>
      !participant.guestName?.trim() && participantUserId(participant.user) === viewerId
        ? participant
        : { ...participant, scores: [], scoreDetailsVisible: false },
    ),
  };
}
