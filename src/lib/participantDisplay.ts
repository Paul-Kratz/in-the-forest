import type { IUser } from "@/models";

export const MAX_GUEST_NAME_LENGTH = 50;

export const normalizeParticipantName = (name: string) =>
  name.trim().toLowerCase();

export const getRegisteredParticipantDisplayName = (
  user: Pick<IUser, "name" | "email">,
  isCurrentUser: boolean,
) => {
  const name = user.name?.trim();

  if (name) {
    return name;
  }

  return user.email?.trim() || (isCurrentUser ? "You" : "Unnamed archer");
};
