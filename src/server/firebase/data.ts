import { isDeepStrictEqual } from "node:util";
import { Filter, type DocumentSnapshot, type Transaction } from "firebase-admin/firestore";
import { CLUBS, getClubPegColors } from "@/clubs";
import { isValidObjectId } from "@/lib/isValidObjectId";
import { newId } from "@/lib/newId";
import { normalizeParticipantName } from "@/lib/participantDisplay";
import { scoreStation } from "@/lib/scoreStats";
import { limitShootScoreDetails } from "@/lib/shootScoreVisibility";
import type { IScoringFormat, IShoot, IShootChartData, ScoreEdit, ShootParticipantInput } from "@/models";
import { formatResponse } from "../formatResponse";
import {
  buildShootRoster,
  prepareParticipants,
  ShootValidationError,
  validateRegisteredParticipants,
} from "../shootParticipantInput";
import { adminAuth, db } from "./admin";
import {
  allowedPointsByArrow,
  hasRoomForScores,
  toParticipant,
  toShoot,
  type Card,
  type CardScore,
  type PublicUser,
} from "./card";

type StoredCard = Card<IScoringFormat | null>;

type Profile = {
  name: string | null;
  email: string | null;
  userNumber: number;
  deleted?: false;
};

type DeletionCounts = { deletedShoots: number; anonymizedShoots: number };
type DeletedProfile = DeletionCounts & { deleted: true };

const shoots = db.collection("shoots");
const profiles = db.collection("users");
const profileRef = (uid: string) => profiles.doc(uid);
const shootRef = (id: string) => shoots.doc(id.toLowerCase());
const memberShoots = (uid: string) => shoots.where("memberIds", "array-contains", uid);

function readProfile(snapshot: DocumentSnapshot) {
  const data = snapshot.data() as Profile | DeletedProfile | undefined;
  return data && !data.deleted ? data : null;
}

function readCard(snapshot: DocumentSnapshot) {
  const data = snapshot.data() as StoredCard | undefined;
  return data ? { ...data, id: snapshot.id } : null;
}

async function getPublicUsers(cards: StoredCard[]) {
  const ids = new Set<string>();
  for (const card of cards) {
    for (const { user } of card.participants) {
      if (user) ids.add(user);
    }
  }
  const users = new Map<string, PublicUser>();
  if (ids.size) {
    const snapshots = await db.getAll(
      ...Array.from(ids, profileRef),
      { fieldMask: ["name", "deleted"] },
    );
    for (const snapshot of snapshots) {
      const profile = readProfile(snapshot);
      if (profile) users.set(snapshot.id, { id: snapshot.id, name: profile.name ?? null });
    }
  }
  return users;
}

export async function createNewShoot({
  userId,
  clubId,
  participants = [],
}: {
  userId: string;
  clubId: string;
  participants?: ShootParticipantInput[];
}) {
  if (!Object.hasOwn(CLUBS, clubId)) throw new Error("Invalid clubId");
  const club = CLUBS[clubId];
  const rosterInput = prepareParticipants(userId, participants, getClubPegColors(club), true);
  const { members, guestNames } = rosterInput;
  const memberIds = [...members.keys()];
  const ref = shootRef(newId());

  return db.runTransaction(async (tx) => {
    const format = await tx.get(db.collection("scoringFormats").doc(club.formatId));
    if (!format.exists) throw new Error("Scoring format not found");
    const { name, organization, rules } = format.data() as IScoringFormat;
    const scoringFormat: IScoringFormat = { id: format.id, name, organization, rules };
    const snapshots = await tx.getAll(...memberIds.map(profileRef));
    const registeredUsers = snapshots.flatMap((snapshot) => {
      const profile = readProfile(snapshot);
      return profile ? [{ id: snapshot.id, name: profile.name, email: profile.email }] : [];
    });
    validateRegisteredParticipants(userId, registeredUsers, members.size, guestNames);

    const now = new Date().toISOString();
    const totalStations = scoringFormat.rules.defaultTargets;
    const scores: Record<string, CardScore> = {};
    const cardParticipants = buildShootRoster(rosterInput, totalStations, now).map(
      ({ userId, scores: participantScores, ...participant }) => ({
        ...participant,
        user: userId,
        scoreIds: participantScores.map(({ id, ...score }) => {
          scores[id] = { ...score, participantId: participant.id };
          return id;
        }),
      }),
    );
    const card: Card = {
      id: ref.id,
      __v: 0,
      lastMutationId: null,
      schemaVersion: 1,
      createdBy: userId,
      clubId,
      totalStations,
      completed: false,
      notes: null,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
      participantCount: cardParticipants.length,
      scoringFormat,
      participants: cardParticipants,
      allowedPoints: allowedPointsByArrow(scoringFormat.rules),
      memberIds,
      scores,
    };
    if (!hasRoomForScores(card)) {
      throw new ShootValidationError("Fully scored card exceeds Firestore's 1 MiB limit");
    }
    tx.create(ref, card);
    return formatResponse<IShoot>(toShoot(card));
  });
}

export async function getResumableShootId(
  shootId: string,
  userId: string,
): Promise<string | undefined> {
  if (!isValidObjectId(shootId)) return undefined;
  const [snapshot] = await db.getAll(shootRef(shootId), { fieldMask: ["createdBy", "completed"] });
  if (snapshot.get("createdBy") === userId && snapshot.get("completed") === false) {
    return snapshot.id;
  }
}

export async function getShootWithAccess({
  shootId,
  userId,
}: {
  shootId: string;
  userId: string;
}): Promise<"not-found" | "forbidden" | IShoot> {
  if (!isValidObjectId(shootId)) return "not-found";
  const card = readCard(await shootRef(shootId).get());
  if (!card) return "not-found";
  if (card.createdBy !== userId && !card.participants.some(({ user }) => user === userId)) {
    return "forbidden";
  }
  const users = await getPublicUsers([card]);
  return limitShootScoreDetails(formatResponse<IShoot>(toShoot(card, users)), userId);
}

async function readMemberCards(userId: string) {
  const { docs } = await memberShoots(userId).get();
  return docs
    .map((snapshot) => readCard(snapshot)!)
    .filter(({ participants }) => participants.some(({ user }) => user === userId))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

export async function getParticipatedShoots(userId: string) {
  const cards = (await readMemberCards(userId)).reverse();
  const users = await getPublicUsers(cards);
  return cards.map((card) =>
    limitShootScoreDetails(formatResponse<IShoot>(toShoot(card, users)), userId),
  );
}

export async function getShootChartData(userId: string): Promise<IShootChartData[]> {
  const cards = await readMemberCards(userId);
  return cards.map((card) => {
    const { id, clubId, createdAt, completed, totalStations } = card;
    const archer = card.participants.find(({ user }) => user === userId)!;
    return {
      id,
      clubId,
      createdAt,
      completed,
      totalStations,
      participant: toParticipant(card, archer, userId),
    };
  });
}

export async function listUsers(userId: string) {
  const [profileDocs, cardDocs] = await Promise.all([
    profiles.select("name", "userNumber", "deleted").get(),
    memberShoots(userId).select("participants").get(),
  ]);
  const users = profileDocs.docs.flatMap((snapshot) => {
    const profile = readProfile(snapshot);
    return profile ? [{ id: snapshot.id, name: profile.name, userNumber: profile.userNumber }] : [];
  });
  const counts = new Map<string, number>();
  for (const card of cardDocs.docs) {
    const participants = card.get("participants") as StoredCard["participants"];
    if (!participants.some(({ user }) => user === userId)) continue;
    for (const { user } of participants) {
      if (user && user !== userId) counts.set(user, (counts.get(user) ?? 0) + 1);
    }
  }
  const companions = users
    .flatMap((user) => {
      const sharedShoots = counts.get(user.id);
      return sharedShoots ? [{ ...user, sharedShoots }] : [];
    })
    .sort((a, b) => b.sharedShoots - a.sharedShoots || a.userNumber - b.userNumber)
    .slice(0, 5);
  return { users, companions };
}

export async function updateUserName(id: string, name: string) {
  const ref = profileRef(id);
  return db.runTransaction(async (tx) => {
    if (!readProfile(await tx.get(ref))) return null;
    tx.update(ref, { name, updatedAt: new Date().toISOString() });
    return { id, name };
  });
}

type OwnedVersionedShoot = { shootId: string; userId: string; expectedVersion: number };

async function readOwnedCard(tx: Transaction, shootId: string, userId: string) {
  if (!isValidObjectId(shootId)) return null;
  // Match account deletion's lock order by reading the user before the shoot.
  if (!readProfile(await tx.get(profileRef(userId)))) return null;
  const card = readCard(await tx.get(shootRef(shootId)));
  return card?.createdBy === userId ? card : null;
}

export async function deleteShoot({
  shootId,
  userId,
  expectedVersion,
  expectedScores,
}: OwnedVersionedShoot & { expectedScores?: Record<string, CardScore> }) {
  return db.runTransaction(async (tx) => {
    const card = await readOwnedCard(tx, shootId, userId);
    if (!card) return "not-found" as const;
    if (card.__v !== expectedVersion) return "conflict" as const;
    if (Object.hasOwn(card, "changedScoreId") && !isDeepStrictEqual(card.scores, expectedScores)) {
      return "conflict" as const;
    }

    tx.delete(shootRef(card.id));
    return "deleted" as const;
  });
}

export async function updateShoot({
  shootId,
  userId,
  notes,
  completed,
  expectedVersion,
  expectedScores,
}: OwnedVersionedShoot & {
  notes?: string | null;
  completed?: boolean;
  expectedScores?: Record<string, CardScore>;
}) {
  return db.runTransaction(async (tx) => {
    const card = await readOwnedCard(tx, shootId, userId);
    if (!card) return "not-found" as const;
    if (card.__v !== expectedVersion) return "conflict" as const;
    if (completed === true && !isDeepStrictEqual(card.scores, expectedScores)) {
      return "conflict" as const;
    }

    if (notes != null && card.scoringFormat && !hasRoomForScores({ ...card, scoringFormat: card.scoringFormat, notes })) {
      throw new ShootValidationError("Shorten the notes to leave room for every score.");
    }
    const now = new Date().toISOString();
    tx.update(shootRef(card.id), {
      ...(notes === undefined ? {} : { notes }),
      ...(completed === undefined ? {} : { completed, completedAt: completed ? now : null }),
      updatedAt: now,
      __v: card.__v + 1,
      lastMutationId: null,
    });
    return "updated" as const;
  });
}

export async function updateRound({
  participantId,
  shootId,
  userId,
  roundNumber,
  arrowNumber,
  score,
  mutationId,
  expectedVersion,
  createdAt,
}: ScoreEdit & OwnedVersionedShoot & { mutationId: string }) {
  return db.runTransaction(async (tx) => {
    const card = await readOwnedCard(tx, shootId, userId);
    if (!card) return null;
    const version = expectedVersion + 1;
    if (card.lastMutationId === mutationId) {
      return card.__v === version ? { mutationId, version } : "conflict" as const;
    }
    if (card.completed || card.__v !== expectedVersion || Object.hasOwn(card, "changedScoreId")) {
      return "conflict" as const;
    }
    if (!Number.isInteger(roundNumber) || roundNumber < 1 || roundNumber > card.totalStations) {
      return null;
    }

    const participant = card.participants.find(({ id }) => id === participantId.toLowerCase());
    const scoreId = participant?.scoreIds.find((id) => card.scores[id]?.roundNumber === roundNumber);
    if (!scoreId) return null;

    const station = card.scores[scoreId];
    if (card.scoringFormat?.rules.stopOnFirstHit && score !== null &&
        !card.allowedPoints["1"].includes(score)) return "invalid-arrow" as const;
    const result = scoreStation(station, card.scoringFormat?.rules, score, arrowNumber);
    if (!result) return "invalid-arrow" as const;
    tx.update(shootRef(card.id), {
      [`scores.${scoreId}`]: {
        ...station,
        ...result,
        scoredAt: result.score === null ? null : new Date(createdAt).toISOString(),
      },
      updatedAt: new Date().toISOString(),
      __v: version,
      lastMutationId: mutationId,
    });
    return { mutationId, version };
  });
}

export async function deleteUserAccount(userId: string): Promise<DeletionCounts> {
  const ref = profileRef(userId);
  const counts = await db.runTransaction(async (tx) => {
    const profile = (await tx.get(ref)).data() as Profile | DeletedProfile | undefined;
    if (!profile) throw new Error("User not found");
    if (profile.deleted) {
      const { deletedShoots, anonymizedShoots } = profile;
      return { deletedShoots, anonymizedShoots };
    }

    const affected = await tx.get(shoots.where(Filter.or(
      Filter.where("createdBy", "==", userId),
      Filter.where("memberIds", "array-contains", userId),
    )).orderBy("__name__"));
    let deletedShoots = 0;
    let anonymizedShoots = 0;
    const guestName = profile.name?.trim() || "Deleted archer";
    const updatedAt = new Date().toISOString();
    for (const snapshot of affected.docs) {
      const card = readCard(snapshot)!;
      if (card.createdBy === userId && card.participants.every(({ user }) => user === userId)) {
        tx.delete(snapshot.ref);
        deletedShoots++;
        continue;
      }

      const participant = card.participants.find(({ user }) => user === userId);
      if (!participant) continue;
      participant.user = null;
      participant.guestName = guestName;
      participant.guestNameNormalized = normalizeParticipantName(guestName);

      tx.update(snapshot.ref, {
        participants: card.participants,
        memberIds: card.memberIds.filter((uid) => uid !== userId),
        __v: card.__v + 1,
        lastMutationId: null,
        updatedAt,
      });
      anonymizedShoots++;
    }

    // Keep retries idempotent and prevent a pending sign-in from recreating the profile.
    tx.set(ref, { deleted: true, deletedShoots, anonymizedShoots });
    return { deletedShoots, anonymizedShoots };
  });

  try {
    await adminAuth.deleteUser(userId);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "auth/user-not-found")) {
      throw error;
    }
  }
  return counts;
}
