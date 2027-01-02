/** @jest-environment node */

import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { createLocalDb } from "@/offline/storage";
import { syncNextScore } from "@/offline/syncNextScore";
import { createTestShootData } from "@/testFixtures/shoot";
import { updateRound } from "@/server/updateRound";
import { scoringFormats } from "./schema";
import { closeDb, db } from "./testDb";

jest.mock("@/db/client", () => jest.requireActual("@/db/testDb"));
const local = createLocalDb("scorecard-migration");
afterAll(() => local.delete());
afterAll(closeDb);

it("migrates ordered scorecards without invalidating a pending retry", async () => {
  const migrate = (file: string) =>
    db.$client.exec(readFileSync(`drizzle/${file}.sql`, "utf8"));
  await migrate("0000_archery");
  await migrate("0001_user_numbers");
  await migrate("0002_score_receipt");
  await migrate("0003_untrack_mongo_archive");

  await db.$client.exec(`
    INSERT INTO users (id) VALUES ('owner');
    INSERT INTO shoots (id, created_by, club_id, total_stations, version, last_mutation_id)
      VALUES ('card', 'owner', 'carrowmore', 18, 5, 'pending'), ('empty', 'owner', 'carrowmore', 18, 0, NULL);
    INSERT INTO shoot_participants (id, shoot_id, position, user_id, guest_name, guest_name_normalized, peg_color, joined_at)
      VALUES ('guest', 'card', 1, NULL, 'Guest', 'guest', 'red', '2025-01-01 10:00:00+01'),
             ('archer', 'card', 0, 'owner', NULL, NULL, 'yellow', '2025-01-01 09:00:00.123Z');
    INSERT INTO scores (id, participant_id, position, round_number, score, scored_at)
      VALUES ('blank', 'archer', 4, 2, NULL, NULL),
             ('miss', 'archer', 1, 3, 0, '2025-01-01 10:15:00.456+01'),
             ('hit', 'archer', 0, 7, 7.5, '2025-01-01 09:05:00Z');
  `);
  await local.shoots.put({
    id: "card",
    userId: "owner",
    syncVersion: 1,
    currentStation: 3,
    selectedParticipantId: "archer",
    shoot: createTestShootData({ id: "card", createdBy: "owner", __v: 4 }),
  });
  await local.pendingScores.add({
    shootId: "card",
    userId: "owner",
    participantId: "archer",
    roundNumber: 3,
    score: 0,
    createdAt: Date.parse("2025-01-01T09:15:00.456Z"),
    expectedVersion: 4,
    mutationId: "pending",
  });
  await db.$client.exec("UPDATE scores SET score = 'NaN' WHERE id = 'hit'");
  await expect(migrate("0004_scorecards")).rejects.toThrow("nonfinite scores");
  await db.$client.exec("UPDATE scores SET score = 7.5 WHERE id = 'hit'");
  await migrate("0004_scorecards");

  // Read only the columns present at each migration step.
  const cards = async () => {
    const result = await db.$client.query<Record<string, unknown>>(
      "SELECT * FROM shoots ORDER BY id",
    );
    return result.rows;
  };
  const scorecards = await cards();
  expect(scorecards[1].participants).toEqual([]);
  expect(scorecards[0].participants).toEqual([
    {
      id: "archer",
      userId: "owner",
      guestName: null,
      guestNameNormalized: null,
      pegColor: "yellow",
      joinedAt: "2025-01-01T09:00:00.123Z",
      scores: [
        {
          id: "hit",
          roundNumber: 7,
          score: 7.5,
          scoredAt: "2025-01-01T09:05:00.000Z",
        },
        {
          id: "miss",
          roundNumber: 3,
          score: 0,
          scoredAt: "2025-01-01T09:15:00.456Z",
        },
        { id: "blank", roundNumber: 2, score: null, scoredAt: null },
      ],
    },
    {
      id: "guest",
      userId: null,
      guestName: "Guest",
      guestNameNormalized: "guest",
      pegColor: "red",
      joinedAt: "2025-01-01T09:00:00.000Z",
      scores: [],
    },
  ]);

  await migrate("0005_retire_score_tables");
  const retiredTables = await db.$client.query<{
    scores: string | null;
    participants: string | null;
  }>(`
    SELECT to_regclass('public.scores') AS scores,
      to_regclass('public.shoot_participants') AS participants
  `);
  expect(retiredTables.rows[0]).toEqual({ scores: null, participants: null });
  expect(await cards()).toEqual(scorecards);

  await migrate("0006_scoring_formats");
  expect(await db.select().from(scoringFormats)).toEqual([]);
  const beforeRetry = await cards();
  expect(beforeRetry).toEqual(
    scorecards.map((card) => ({ ...card, scoringFormat: null })),
  );

  await syncNextScore(local, "card", "owner", async (request) => {
    const receipt = await updateRound({ ...request, userId: "owner" });
    if (!receipt || typeof receipt === "string") throw new Error("Retry rejected");
    return receipt;
  });
  expect(await local.pendingScores.count()).toBe(0);
  expect((await local.shoots.get("card"))?.shoot.__v).toBe(5);
  expect(await cards()).toEqual(beforeRetry);
});
