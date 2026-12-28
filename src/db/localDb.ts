import Dexie, { type EntityTable } from "dexie";
import type { IShootDenormalized } from "@/models";

export interface LocalShoot {
  id: string;
  userId: string;
  shoot: IShootDenormalized;
  currentStation: number;
  selectedParticipantId: string | null;
  // Absent on cards saved before the server enforced score revisions.
  syncVersion?: 1;
}

export interface PendingScore {
  id?: number;
  mutationId: string;
  userId: string;
  shootId: string;
  participantId: string;
  roundNumber: number;
  score: number | null;
  createdAt: number;
  expectedVersion?: number;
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

export const localDb = createLocalDb("ArcheryDB");
