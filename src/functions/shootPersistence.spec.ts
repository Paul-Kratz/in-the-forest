/** @jest-environment node */

jest.mock("@/lib/db", () => jest.requireActual("@/db/testDb"));

import { CLUBS, getClubPegColors } from "@/constants";
import { participants, scores, shoots, users } from "@/db/schema";
import { closeDb, db, resetDb } from "@/db/testDb";
import { eq } from "drizzle-orm";
import { createNewShoot } from "./createNewShoot";
import { deleteShoot } from "./deleteShoot";
import { getCreatedShoots } from "./getCreatedShoots";
import { getParticipatedShoots } from "./getParticipatedShoots";
import { getResumableShootId, getShoot, getShootWithAccess } from "./getShoot";
import { getShootChartData } from "./getShootChartData";
import { updateRound } from "./updateRound";
import { updateShoot } from "./updateShoot";

const creatorId = "507f1f77bcf86cd799439001";
const archerId = "507f1f77bcf86cd79943900a";
const outsiderId = "507f1f77bcf86cd799439003";
const missingId = "507f1f77bcf86cd799439004";
const clubId = "carrowmore";
const [defaultPeg, alternatePeg] = getClubPegColors(CLUBS[clubId]);

const create = (input: Partial<Parameters<typeof createNewShoot>[0]> = {}) =>
  createNewShoot({ userId: creatorId, clubId, ...input });

beforeEach(async () => {
  await resetDb();
  await db.insert(users).values([
    { id: creatorId, name: "Creator", email: "creator@example.com" },
    { id: archerId, name: "Archer", email: "archer@example.com" },
    { id: outsiderId, name: "Outsider" },
  ]);
});

afterAll(closeDb);

describe("createNewShoot", () => {
  it.each(["carrowmore", "marbleArchers"])(
    "creates one score slot per station for each participant at %s",
    async (club) => {
      const shoot = await create({ clubId: club });
      const { totalStations } = CLUBS[club];

      expect(shoot).toMatchObject({
        id: expect.stringMatching(/^[a-f0-9]{24}$/),
        createdBy: creatorId,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
        firstScoredAt: null,
        completed: false,
        completedAt: null,
        notes: null,
        schemaVersion: 1,
        __v: 0,
        totalStations,
        participantCount: 1,
        scoredCount: 0,
        totalScoreSlots: totalStations,
      });
      const [participant] = shoot.participants;
      expect(participant).toMatchObject({
        id: expect.stringMatching(/^[a-f0-9]{24}$/),
        user: creatorId,
        guestName: null,
        joinedAt: expect.any(String),
        scoredCount: 0,
        totalScore: 0,
      });
      expect(participant.scores).toEqual(
        Array.from({ length: totalStations }, (_, index) => ({
          id: expect.stringMatching(/^[a-f0-9]{24}$/),
          roundNumber: index + 1,
          score: null,
          scoredAt: null,
        })),
      );
      expect(await getShoot({ shootId: shoot.id })).toMatchObject({
        id: shoot.id,
        participants: [{
          ...participant,
          user: { id: creatorId, name: "Creator" },
        }],
      });
    },
  );

  it("keeps registered input order, auto-includes the creator, and trims guest names", async () => {
    const shoot = await create({
      participants: [
        { guestName: "  Club Guest ", pegColor: alternatePeg },
        { userId: archerId.toUpperCase() },
        { userId: archerId.toUpperCase(), pegColor: alternatePeg },
      ],
    });

    expect(shoot.participants).toMatchObject([
      { user: archerId, guestName: null, pegColor: alternatePeg },
      { user: creatorId, guestName: null, pegColor: defaultPeg },
      {
        user: null,
        guestName: "Club Guest",
        guestNameNormalized: "club guest",
        pegColor: alternatePeg,
      },
    ]);
    expect(shoot.totalScoreSlots).toBe(3 * CLUBS[clubId].totalStations);
  });

  it.each([
    [{ clubId: "unknown" }, "Invalid clubId"],
    [{ participants: [{ userId: missingId }] }, "One or more participant userIds do not exist"],
    [{ participants: [{ userId: archerId, guestName: "Guest" }] }, "Participants must have exactly one identity"],
    [{ participants: [{ guestName: " " }] }, "Participants must have exactly one identity"],
    [{ participants: [{ guestName: "Charlie", pegColor: "purple" }] }, "Participant peg colors are not supported by the selected club"],
    [{ participants: [{ guestName: "Charlie" }, { guestName: " charlie " }] }, "Guest names must be unique"],
    [{ participants: [{ guestName: " cReAtOr " }] }, "Guest names cannot match selected registered participant names"],
    [{ participants: [{ guestName: "x".repeat(51) }] }, "Guest names must be 50 characters or fewer"],
  ])("rejects invalid input %j without storing a shoot", async (input, message) => {
    await expect(create(input)).rejects.toThrow(message);
    expect(await db.select().from(shoots)).toEqual([]);
  });
});

describe("shoot reads", () => {
  it("offers Resume only to the owner of an existing unfinished shoot", async () => {
    const { id } = await create({ participants: [{ userId: archerId }] });
    expect(await getResumableShootId(id, creatorId)).toBe(id);
    expect(await getResumableShootId(id.toUpperCase(), creatorId)).toBe(id);
    expect(await getResumableShootId("\0", creatorId)).toBeUndefined();
    expect(await getResumableShootId(id, archerId)).toBeUndefined();
    expect(await getResumableShootId(missingId, creatorId)).toBeUndefined();
    await updateShoot({ shootId: id, userId: creatorId, completed: true });
    expect(await getResumableShootId(id, creatorId)).toBeUndefined();
  });

  it("reports existence and access, exposing only registered display names", async () => {
    const shoot = await create({
      participants: [{ userId: archerId }, { guestName: "Guest" }],
    });

    expect(await getShootWithAccess({ shootId: missingId, userId: creatorId })).toEqual({
      exists: false,
      isCreator: false,
      isParticipant: false,
      shoot: null,
    });
    expect(await getShoot({ shootId: missingId })).toBeNull();

    const access = (userId: string) => getShootWithAccess({ shootId: shoot.id, userId });
    expect(await access(creatorId)).toMatchObject({ exists: true, isCreator: true, isParticipant: true });
    expect(await access(outsiderId)).toMatchObject({ exists: true, isCreator: false, isParticipant: false });
    const archerAccess = await access(archerId);
    expect(archerAccess).toMatchObject({ exists: true, isCreator: false, isParticipant: true });
    expect(archerAccess.shoot?.participants.map(({ user }) => user)).toEqual([
      { id: archerId, name: "Archer" },
      { id: creatorId, name: "Creator" },
      null,
    ]);
  });

  it("orders history newest first and only includes other archers' totals in shared history", async () => {
    const older = await create({ participants: [{ userId: archerId }, { guestName: "Guest" }] });
    const newer = await create({ userId: archerId, participants: [{ userId: creatorId }] });
    const solo = await create();
    await db.update(shoots).set({ createdAt: new Date("2024-01-01") }).where(eq(shoots.id, older.id));
    await db.update(shoots).set({ createdAt: new Date("2024-02-01") }).where(eq(shoots.id, newer.id));
    await updateRound({
      shootId: older.id,
      userId: creatorId,
      participantId: older.participants[0].id,
      roundNumber: 1,
      score: 15,
    });
    await updateRound({
      shootId: older.id,
      userId: creatorId,
      participantId: older.participants[1].id,
      roundNumber: 2,
      score: 8,
    });

    const created = await getCreatedShoots(creatorId);
    expect(created.map(({ id }) => id)).toEqual([solo.id, older.id]);
    expect(created[1].participants[1].scores[1].score).toBe(8);

    const participated = await getParticipatedShoots(archerId);
    expect(participated.map(({ id }) => id)).toEqual([newer.id, older.id]);
    expect(participated[0].participants[0].scores).toHaveLength(newer.totalStations);
    expect(participated[1].participants).toMatchObject([
      {
        user: { id: archerId, name: "Archer" },
        totalScore: 15,
        scoredCount: 1,
        scores: [{ score: 15 }, ...Array.from({ length: older.totalStations - 1 }, () => ({ score: null }))],
      },
      { totalScore: 8, scoredCount: 1, scores: [], scoreDetailsVisible: false },
      { guestName: "Guest", scores: [], scoreDetailsVisible: false },
    ]);

    const charts = await getShootChartData(archerId);
    expect(charts.map(({ id }) => id)).toEqual([older.id, newer.id]);
    expect(charts[0]).toEqual({
      id: older.id,
      clubId,
      createdAt: "2024-01-01T00:00:00.000Z",
      completed: false,
      totalStations: older.totalStations,
      participant: {
        ...participated[1].participants[0],
        user: archerId,
      },
    });
  });

  it("preserves stored participant and score order for historical data", async () => {
    const shoot = await create({ participants: [{ userId: archerId }, { guestName: "Guest" }] });
    const first = shoot.participants[0];
    const last = first.scores[first.scores.length - 1];

    // Imported scores may be sparse or ordered independently of the round number.
    await db.delete(scores).where(eq(scores.id, first.scores[0].id!));
    await db.update(scores).set({ position: 0 }).where(eq(scores.id, last.id!));

    const fetched = await getShoot({ shootId: shoot.id.toUpperCase() });
    expect(fetched?.participants.map(({ id }) => id)).toEqual(shoot.participants.map(({ id }) => id));
    expect(fetched?.participants[0].scores[0].id).toBe(last.id);
    expect(fetched?.totalScoreSlots).toBe(shoot.totalScoreSlots);
    expect((await getShootChartData(archerId))[0].participant.scores[0].id).toBe(last.id);
  });
});

describe("shoot writes", () => {
  it("handles editing notes and marking a shoot complete or incomplete", async () => {
    const shoot = await create();
    const target = { shootId: shoot.id, userId: creatorId };

    expect(await updateShoot({ ...target, userId: outsiderId, completed: true })).toMatchObject({ matchedCount: 0 });
    expect(await updateShoot({ ...target, notes: "Great session", completed: true })).toMatchObject({
      matchedCount: 1,
      modifiedCount: 1,
    });
    const completed = await getShoot(target);
    expect(completed).toMatchObject({
      notes: "Great session",
      completed: true,
      completedAt: expect.any(String),
    });
    await updateShoot({ ...target, notes: "" });
    expect(await getShoot(target)).toMatchObject({ notes: "", completedAt: completed?.completedAt });
    await updateShoot({ ...target, completed: false });
    expect(await getShoot(target)).toMatchObject({ notes: "", completed: false, completedAt: null });
  });

  it("derives totals, counts, and the earliest score timestamp after edits and clears", async () => {
    const shoot = await create({ participants: [{ guestName: "Guest" }] });
    const [creator, guest] = shoot.participants;
    const target = { shootId: shoot.id, userId: creatorId };
    const earlier = new Date("2024-02-01");
    await db.update(scores).set({ score: 10, scoredAt: earlier }).where(eq(scores.id, guest.scores[0].id!));

    const round = { ...target, participantId: creator.id, roundNumber: 2 };
    expect(await updateRound({ ...round, score: 0 })).toEqual({ matchedCount: 1, modifiedCount: 1 });
    expect(await updateRound({ ...round, roundNumber: 1, score: 7.5 })).toEqual({ matchedCount: 1, modifiedCount: 1 });
    expect(await getShoot(target)).toMatchObject({
      firstScoredAt: earlier.toISOString(),
      scoredCount: 3,
      participants: [
        { totalScore: 7.5, scoredCount: 2 },
        { totalScore: 10, scoredCount: 1 },
      ],
    });

    await updateRound({ ...round, participantId: guest.id, roundNumber: 1, score: null });
    await updateRound({ ...round, roundNumber: 1, score: null });
    const cleared = await getShoot(target);
    expect(cleared?.firstScoredAt).toBe(cleared?.participants[0].scores[1].scoredAt);
    expect(cleared?.scoredCount).toBe(1);
    expect(cleared?.participants[1].scores[0]).toMatchObject({ score: null, scoredAt: null });
    await updateRound({ ...round, score: null });
    expect(await getShoot(target)).toMatchObject({ firstScoredAt: null, scoredCount: 0 });
  });

  it("rejects out-of-scope scores without modifying any shoot", async () => {
    const shoot = await create();
    const otherShoot = await create();
    const target = {
      shootId: shoot.id,
      userId: creatorId,
      participantId: shoot.participants[0].id,
      roundNumber: 1,
      score: 12,
    };
    for (const changes of [
      { shootId: missingId },
      { userId: outsiderId },
      { participantId: missingId },
      { participantId: otherShoot.participants[0].id },
      { roundNumber: 99 },
      { roundNumber: Number.MAX_SAFE_INTEGER },
    ]) {
      expect(await updateRound({ ...target, ...changes })).toEqual({ matchedCount: 0, modifiedCount: 0 });
    }

    expect(await getShoot(target)).toMatchObject({ scoredCount: 0, updatedAt: shoot.updatedAt });
    expect(await getShoot({ shootId: otherShoot.id })).toMatchObject({ scoredCount: 0 });
  });

  it("deletes only the creator's shoot and cascades to its participants and scores", async () => {
    const shoot = await create();
    const target = { shootId: shoot.id, userId: creatorId };

    expect(await deleteShoot({ ...target, userId: archerId })).toEqual({ acknowledged: true, deletedCount: 0 });
    expect(await deleteShoot(target)).toEqual({ acknowledged: true, deletedCount: 1 });
    expect(await deleteShoot(target)).toEqual({ acknowledged: true, deletedCount: 0 });
    expect(await getShoot(target)).toBeNull();
    expect(await db.select().from(participants)).toEqual([]);
    expect(await db.select().from(scores)).toEqual([]);
  });

  it("prevents a deleted creator from writing to a retained shared shoot", async () => {
    const shoot = await create({ participants: [{ userId: archerId }] });
    const formerCreator = shoot.participants.find(({ user }) => user === creatorId)!;
    await db.update(participants).set({ userId: null, guestName: "Former creator" }).where(eq(participants.id, formerCreator.id));
    await db.delete(users).where(eq(users.id, creatorId));
    const target = { shootId: shoot.id, userId: creatorId };

    expect(await updateShoot({ ...target, notes: "Changed" })).toMatchObject({ matchedCount: 0 });
    expect(await updateRound({
      ...target,
      participantId: formerCreator.id,
      roundNumber: 1,
      score: 10,
    })).toEqual({ matchedCount: 0, modifiedCount: 0 });
    expect(await deleteShoot(target)).toMatchObject({ deletedCount: 0 });
    expect(await getShoot(target)).toMatchObject({ createdBy: creatorId, scoredCount: 0 });
  });
});
