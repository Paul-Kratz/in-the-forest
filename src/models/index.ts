import { getRegisteredParticipantDisplayName } from "@/helpers/participantDisplay";
import { isParticipantUser } from "@/helpers/shootScoreVisibility";

type DateLike = Date | string | null | undefined;

export interface IDenormalizedScore {
  id?: string;
  roundNumber: number;
  score: number | null;
  scoredAt?: DateLike;
}

export interface IDenormalizedParticipantUserInfo {
  id?: string;
  email?: string | null;
  name?: string | null;
}

export interface IDenormalizedParticipant {
  id: string;
  user?: string | null | IDenormalizedParticipantUserInfo;
  guestName?: string | null;
  guestNameNormalized?: string | null;
  pegColor?: string | null;
  joinedAt: DateLike;
  scores: IDenormalizedScore[];
  scoreDetailsVisible?: boolean;
  totalScore: number;
  scoredCount: number;
}

export interface IShootDenormalized {
  id: string;
  __v: number;
  schemaVersion: number;
  createdAt: DateLike;
  updatedAt: DateLike;
  firstScoredAt?: DateLike;
  completedAt?: DateLike;
  createdBy: string;
  clubId: string;
  totalStations: number;
  completed: boolean;
  notes?: string | null;
  participantCount: number;
  scoredCount: number;
  totalScoreSlots: number;
  participants: IDenormalizedParticipant[];
}

export function participantView(participant: IDenormalizedParticipant, currentUserId: string) {
  const { guestName, user, scores } = participant;
  const isCurrentUser = isParticipantUser(participant, currentUserId);
  const profile = typeof user === "object" && user ? user : {};
  const displayName = guestName?.trim() || getRegisteredParticipantDisplayName(profile, isCurrentUser);
  const scoreDetailsVisible = participant.scoreDetailsVisible !== false;

  return {
    ...participant,
    isCurrentUser,
    isGuest: Boolean(guestName?.trim()),
    displayName,
    label: isCurrentUser ? `${displayName} (you)` : displayName,
    scoreDetailsVisible,
    completedStationCount: scoreDetailsVisible
      ? scores.filter(({ score }) => score !== null).length
      : participant.scoredCount,
  };
}

export type ShootParticipant = ReturnType<typeof participantView>;

export function scoreAt(participant: Pick<IDenormalizedParticipant, "scores">, station: number) {
  return participant.scores.find(row => row.roundNumber === station)?.score ?? null;
}

export type ClubData = {
  name: string;
  totalStations: number;
  pegColors: string[];
  scoringRows: readonly {
    label: string;
    peg?: string;
    scores: readonly {
      score: number;
      result: string;
    }[];
  }[];
};

export interface IUser {
  userNumber?: number | null;
  id: string;
  name?: string | null;
  email?: string | null;
  emailVerified?: Date | null;
  image?: string | null;
  isGuest?: boolean;
  createdAt: Date;
  updatedAt: Date;
  sharedShoots?: number;
}

export type ShootParticipantInput = {
  userId?: string;
  guestName?: string;
  pegColor?: string;
};

export interface IShootChartData {
  id: string;
  clubId: string;
  createdAt: string;
  completed: boolean;
  totalStations: number;
  participant: {
    id: string;
    user?: string | IUser | null;
    pegColor?: string | null;
    totalScore: number;
    scoredCount: number;
    scores: {
      id: string;
      roundNumber: number;
      score: number | null;
      scoredAt?: string | null;
    }[];
  };
}
