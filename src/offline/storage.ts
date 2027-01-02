import Dexie, { type EntityTable } from "dexie";
import type { IShoot, ScoreEdit } from "@/models";
import type { CardScore } from "@/server/firebase/card";
import { firebaseDemo } from "@/lib/runtimeConfig";

export interface LocalShoot {
  id: string;
  userId: string;
  shoot: IShoot;
  currentStation: number;
  selectedParticipantId: string | null;
  // Absent on cards saved before the server enforced score revisions.
  syncVersion?: 1;
}

export function isEditableCard(card: LocalShoot | undefined, userId: string): card is LocalShoot {
  return card?.syncVersion === 1 && card.userId === userId &&
    card.shoot.createdBy === userId && !card.shoot.completed;
}

export interface PendingScore extends ScoreEdit {
  id?: number;
  mutationId: string;
  userId: string;
  shootId: string;
  // Older clients saved the version on the edit before sending it.
  expectedVersion?: number;
  // Absent on edits queued before the Firebase handoff.
  firestore?: { id: string; before: CardScore; after: CardScore };
}

export function createLocalDb(name: string) {
  const db = new Dexie(name) as Dexie & {
    shoots: EntityTable<LocalShoot, "id">;
    pendingScores: EntityTable<PendingScore, "id">;
  };

  db.version(1).stores({
    shoots: "id, userId",
    pendingScores: "++id, &mutationId, userId, shootId",
  });
  return db;
}

export const localDb = createLocalDb(firebaseDemo ? "ArcheryDemo" : "ArcheryDB");
