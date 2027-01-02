/** @jest-environment node */

jest.mock("@/db/client", () => jest.requireActual("@/db/testDb"));

import { CLUBS, getClubPegColors } from "@/clubs";
import { shoots, users, type StoredParticipant } from "@/db/schema";
import { closeDb, db, resetDb } from "@/db/testDb";
import { formats } from "@/lib/scoringFormats";
import { buildShootRoster, prepareParticipants } from "./shootParticipantInput";
import { formatResponse } from "./formatResponse";
import type { IShoot } from "@/models";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { createNewShoot } from "./createNewShoot";
import { deleteShoot } from "./deleteShoot";
import { getParticipatedShoots } from "./getParticipatedShoots";
import { getResumableShootId, getShootWithAccess } from "./getShoot";
import { getShootChartData } from "./getShootChartData";
import { readShoots } from "./shootData";
import { updateRound } from "./updateRound";
import { updateShoot } from "./updateShoot";
import { updateUserName } from "./users";

const creatorId = "507f1f77bcf86cd799439001";
const archerId = "507f1f77bcf86cd79943900a";
const outsiderId = "507f1f77bcf86cd799439003";
const missingId = "507f1f77bcf86cd799439004";
const clubId = "marbleArchers";
const [defaultPeg, alternatePeg] = getClubPegColors(CLUBS[clubId]);

const create = (input: Partial<Parameters<typeof createNewShoot>[0]> = {}) =>
  createNewShoot({ userId: creatorId, clubId, ...input });

async function historicalTwoArrowShoot() {
  const scoringFormat = formats.find(format => format.id === "wa_3d")!;
  const totalStations = scoringFormat.rules.defaultTargets;
  const roster = prepareParticipants(creatorId, [], ["red"]);
  const [shoot] = await db.insert(shoots).values({
    createdBy: creatorId, clubId: "carrowmore", scoringFormat, totalStations,
    participants: buildShootRoster(roster, totalStations, new Date().toISOString()),
  }).returning();
  return shoot;
}

async function readStoredShoot({ shootId }: { shootId: string }) {
  const [shoot] = await readShoots(eq(shoots.id, shootId.toLowerCase()));
  return shoot ? formatResponse<IShoot>(shoot) : null;
}

const scoreMutation = (expectedVersion: number, createdAt = Date.now()) => ({
  mutationId: randomUUID(),
  expectedVersion,
  createdAt,
});

async function changeRoster(
  shootId: string,
  change: (roster: StoredParticipant[]) => void,
) {
  const [shoot] = await db
    .select({ participants: shoots.participants })
    .from(shoots)
    .where(eq(shoots.id, shootId));
  const roster = shoot.participants;
  change(roster);
  await db
    .update(shoots)
    .set({ participants: roster })
    .where(eq(shoots.id, shootId));
}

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
  it("uses 18-station Big Game for new Carrowmore shoots", async () => {
    const shoot = await create({ clubId: "carrowmore" });
    expect(shoot.totalStations).toBe(18);
    expect(shoot.scoringFormat).toMatchObject({ id: "sifa_big_game", rules: { stopOnFirstHit: true } });
  });

  it.each(["carrowmore", "marbleArchers"])(
    "creates one score slot per station for each participant at %s",
    async (club) => {
      const shoot = await create({ clubId: club });
      const { totalStations } = CLUBS[club];

      expect(shoot).toMatchObject({
        id: expect.stringMatching(/^[a-f0-9]{24}$/),
        createdBy: creatorId,
        scoringFormat: expect.objectContaining({ id: CLUBS[club].formatId }),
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
      expect(shoot).not.toHaveProperty("lastMutationId");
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
      expect(await readStoredShoot({ shootId: shoot.id })).toMatchObject({
        id: shoot.id,
        scoringFormat: shoot.scoringFormat,
        participants: [
          {
            ...participant,
            user: { id: creatorId, name: "Creator" },
          },
        ],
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
    [
      { participants: [{ userId: missingId }] },
      "One or more participant userIds do not exist",
    ],
    [
      { participants: [{ userId: archerId, guestName: "Guest" }] },
      "Participants must have exactly one identity",
    ],
    [
      { participants: [{ guestName: " " }] },
      "Participants must have exactly one identity",
    ],
    [
      { participants: [{ guestName: "Charlie", pegColor: "purple" }] },
      "Participant peg colors are not supported by the selected club",
    ],
    [
      { participants: [{ guestName: "Charlie" }, { guestName: " charlie " }] },
      "Guest names must be unique",
    ],
    [
      { participants: [{ guestName: " cReAtOr " }] },
      "Guest names cannot match selected registered participant names",
    ],
    [
      { participants: [{ guestName: "x".repeat(51) }] },
      "Guest names must be 50 characters or fewer",
    ],
  ])(
    "rejects invalid input %j without storing a shoot",
    async (input, message) => {
      await expect(create(input)).rejects.toThrow(message);
      expect(await db.select().from(shoots)).toEqual([]);
    },
  );
});

describe("shoot reads", () => {
  it("shows a renamed registered archer through the current user profile", async () => {
    const shoot = await create({ participants: [{ userId: archerId }] });
    expect(await updateUserName(archerId, "Renamed Archer")).toEqual({
      id: archerId,
      name: "Renamed Archer",
    });

    const saved = await readStoredShoot({ shootId: shoot.id });
    expect(saved?.participants[0].user).toEqual({
      id: archerId,
      name: "Renamed Archer",
    });
  });

  it("offers Resume only to the owner of an existing unfinished shoot", async () => {
    const { id } = await create({ participants: [{ userId: archerId }] });
    expect(await getResumableShootId(id, creatorId)).toBe(id);
    expect(await getResumableShootId(id.toUpperCase(), creatorId)).toBe(id);
    expect(await getResumableShootId("\0", creatorId)).toBeUndefined();
    expect(await getResumableShootId(id, archerId)).toBeUndefined();
    expect(await getResumableShootId(missingId, creatorId)).toBeUndefined();
    await updateShoot({
      shootId: id,
      userId: creatorId,
      completed: true,
      expectedVersion: 0,
    });
    expect(await getResumableShootId(id, creatorId)).toBeUndefined();
  });

  it("shows detailed scores to the creator and each archer's own scores to that archer", async () => {
    const shoot = await create({
      participants: [{ userId: archerId }, { guestName: "Guest" }],
    });
    const [archer, creator] = shoot.participants;
    const createdAt = Date.parse("2024-02-01T10:00:00.123Z");
    await updateRound({
      shootId: shoot.id,
      userId: creatorId,
      participantId: archer.id,
      roundNumber: 1,
      score: 20,
      ...scoreMutation(0, createdAt),
    });
    await updateRound({
      shootId: shoot.id,
      userId: creatorId,
      participantId: creator.id,
      roundNumber: 1,
      score: 8,
      ...scoreMutation(1, createdAt),
    });

    const access = (userId: string) =>
      getShootWithAccess({ shootId: shoot.id.toUpperCase(), userId });
    expect(
      await getShootWithAccess({ shootId: missingId, userId: creatorId }),
    ).toBe("not-found");
    expect(await access(outsiderId)).toBe("forbidden");
    expect(await access(creatorId)).toEqual(
      await readStoredShoot({ shootId: shoot.id }),
    );

    const archerView = await access(archerId);
    expect(archerView).toMatchObject({
      createdBy: creatorId,
      participants: [
        {
          totalScore: 20,
          scores: expect.arrayContaining([
            expect.objectContaining({
              roundNumber: 1,
              score: 20,
              scoredAt: "2024-02-01T10:00:00.123Z",
            }),
          ]),
        },
        {
          totalScore: 8,
          scoredCount: 1,
          scores: [],
          scoreDetailsVisible: false,
        },
        { guestName: "Guest", scores: [], scoreDetailsVisible: false },
      ],
    });
    if (typeof archerView === "string") throw new Error(archerView);
    expect(archerView.participants.map(({ user }) => user)).toEqual([
      { id: archerId, name: "Archer" },
      { id: creatorId, name: "Creator" },
      null,
    ]);
  });

  it("lets the creator read a shoot when they are absent from its participants", async () => {
    const {
      id,
      participants: [archer],
    } = await create({ participants: [{ userId: archerId }] });
    await changeRoster(id, (roster) => {
      roster.splice(1, 1);
    });

    expect(
      await getShootWithAccess({ shootId: id, userId: creatorId }),
    ).toMatchObject({
      createdBy: creatorId,
      participants: [{ id: archer.id, scores: archer.scores }],
    });
  });

  it("orders history newest first and only includes other archers' totals in shared history", async () => {
    const older = await create({
      participants: [{ userId: archerId }, { guestName: "Guest" }],
    });
    const newer = await create({
      userId: archerId,
      participants: [{ userId: creatorId }],
    });
    const solo = await create();
    await db
      .update(shoots)
      .set({ createdAt: new Date("2024-01-01") })
      .where(eq(shoots.id, older.id));
    await db
      .update(shoots)
      .set({ createdAt: new Date("2024-02-01") })
      .where(eq(shoots.id, newer.id));
    await updateRound({
      shootId: older.id,
      userId: creatorId,
      participantId: older.participants[0].id,
      roundNumber: 1,
      score: 15,
      ...scoreMutation(0),
    });
    await updateRound({
      shootId: older.id,
      userId: creatorId,
      participantId: older.participants[1].id,
      roundNumber: 2,
      score: 8,
      ...scoreMutation(1),
    });

    const creatorHistory = await getParticipatedShoots(creatorId);
    expect(creatorHistory.map(({ id }) => id)).toEqual([
      solo.id,
      newer.id,
      older.id,
    ]);
    expect(creatorHistory[2].participants[1].scores[1].score).toBe(8);
    expect(creatorHistory[2]).not.toHaveProperty("lastMutationId");

    const participated = await getParticipatedShoots(archerId);
    expect(participated.map(({ id }) => id)).toEqual([newer.id, older.id]);
    expect(participated[0].participants[0].scores).toHaveLength(
      newer.totalStations,
    );
    expect(participated[1].participants).toMatchObject([
      {
        user: { id: archerId, name: "Archer" },
        totalScore: 15,
        scoredCount: 1,
        scores: [
          { score: 15 },
          ...Array.from({ length: older.totalStations - 1 }, () => ({
            score: null,
          })),
        ],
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
    const shoot = await create({
      participants: [{ userId: archerId }, { guestName: "Guest" }],
    });
    const first = shoot.participants[0];
    const last = first.scores[first.scores.length - 1];

    // Imported scores may be sparse or ordered independently of the round number.
    await changeRoster(shoot.id, (roster) => {
      roster[0].scores = [
        roster[0].scores[roster[0].scores.length - 1],
        ...roster[0].scores.slice(1, -1),
      ];
    });

    const fetched = await readStoredShoot({ shootId: shoot.id.toUpperCase() });
    expect(fetched?.participants.map(({ id }) => id)).toEqual(
      shoot.participants.map(({ id }) => id),
    );
    expect(fetched?.participants[0].scores[0].id).toBe(last.id);
    expect(fetched?.totalScoreSlots).toBe(shoot.totalScoreSlots);
    expect(
      (await getShootChartData(archerId))[0].participant.scores[0].id,
    ).toBe(last.id);
  });
});

describe("shoot writes", () => {
  it("handles editing notes and marking a shoot complete or incomplete", async () => {
    const shoot = await create();
    const target = { shootId: shoot.id, userId: creatorId };

    expect(
      await updateShoot({
        ...target,
        userId: outsiderId,
        completed: true,
        expectedVersion: 0,
      }),
    ).toBe("not-found");
    expect(
      await updateShoot({
        ...target,
        notes: "Great session",
        completed: true,
        expectedVersion: 0,
      }),
    ).toBe("updated");
    const completed = await readStoredShoot(target);
    expect(completed).toMatchObject({
      notes: "Great session",
      completed: true,
      completedAt: expect.any(String),
      __v: 1,
    });
    expect(
      await updateShoot({ ...target, notes: "Stale", expectedVersion: 0 }),
    ).toBe("conflict");
    await updateShoot({ ...target, notes: "", expectedVersion: 1 });
    expect(await readStoredShoot(target)).toMatchObject({
      notes: "",
      completedAt: completed?.completedAt,
      __v: 2,
    });
    await updateShoot({ ...target, completed: false, expectedVersion: 2 });
    expect(await readStoredShoot(target)).toMatchObject({
      notes: "",
      completed: false,
      completedAt: null,
      __v: 3,
    });
  });

  it("derives totals, counts, and the earliest score timestamp after edits and clears", async () => {
    const shoot = await create({ participants: [{ guestName: "Guest" }] });
    const [creator, guest] = shoot.participants;
    const target = { shootId: shoot.id, userId: creatorId };
    const earlier = new Date("2024-02-01");
    await changeRoster(shoot.id, (roster) => {
      roster[1].scores[0] = {
        ...roster[1].scores[0],
        score: 10,
        scoredAt: earlier.toISOString(),
      };
    });

    const round = { ...target, participantId: creator.id, roundNumber: 2 };
    const firstMutation = scoreMutation(0);
    const secondMutation = scoreMutation(1);
    expect(await updateRound({ ...round, score: 0, ...firstMutation })).toEqual(
      { mutationId: firstMutation.mutationId, version: 1 },
    );
    expect(
      await updateRound({
        ...round,
        roundNumber: 1,
        score: 7.5,
        ...secondMutation,
      }),
    ).toEqual({ mutationId: secondMutation.mutationId, version: 2 });
    expect(await readStoredShoot(target)).toMatchObject({
      firstScoredAt: earlier.toISOString(),
      scoredCount: 3,
      participants: [
        { totalScore: 7.5, scoredCount: 2 },
        { totalScore: 10, scoredCount: 1 },
      ],
    });

    await updateRound({
      ...round,
      participantId: guest.id,
      roundNumber: 1,
      score: null,
      ...scoreMutation(2),
    });
    await updateRound({
      ...round,
      roundNumber: 1,
      score: null,
      ...scoreMutation(3),
    });
    const cleared = await readStoredShoot(target);
    expect(cleared?.firstScoredAt).toBe(
      cleared?.participants[0].scores[1].scoredAt,
    );
    expect(cleared?.scoredCount).toBe(1);
    expect(cleared?.participants[1].scores[0]).toMatchObject({
      score: null,
      scoredAt: null,
    });
    await updateRound({ ...round, score: null, ...scoreMutation(4) });
    expect(await readStoredShoot(target)).toMatchObject({
      firstScoredAt: null,
      scoredCount: 0,
    });
  });

  it("returns the original score receipt when the response was lost", async () => {
    const shoot = await create();
    const request = {
      shootId: shoot.id,
      userId: creatorId,
      participantId: shoot.participants[0].id,
      roundNumber: 1,
      score: 8,
      ...scoreMutation(0, Date.parse("2024-02-01T10:00:00.123Z")),
    };

    await updateRound(request);
    const beforeRetry = await readStoredShoot(request);
    expect(beforeRetry).toMatchObject({
      firstScoredAt: "2024-02-01T10:00:00.123Z",
      __v: 1,
    });
    expect(beforeRetry?.participants[0].scores[0]).toMatchObject({
      score: 8,
      scoredAt: "2024-02-01T10:00:00.123Z",
    });
    expect(Date.parse(String(beforeRetry?.updatedAt))).toBeGreaterThan(
      request.createdAt,
    );
    expect(beforeRetry).not.toHaveProperty("lastMutationId");
    await expect(updateRound(request)).resolves.toEqual({
      mutationId: request.mutationId,
      version: 1,
    });
    await expect(updateRound({ ...request, expectedVersion: 1 })).resolves.toBe(
      "conflict",
    );
    expect(await readStoredShoot(request)).toEqual(beforeRetry);
    expect(
      await db.select({ mutationId: shoots.lastMutationId }).from(shoots),
    ).toEqual([{ mutationId: request.mutationId }]);
  });

  it("accepts one of two concurrent edits targeting the same revision", async () => {
    const shoot = await create();
    const target = {
      shootId: shoot.id,
      userId: creatorId,
      participantId: shoot.participants[0].id,
      roundNumber: 1,
    };
    const requests = [10, 8].map((score) => ({
      ...target,
      score,
      ...scoreMutation(0),
    }));
    const results = await Promise.all(requests.map(updateRound));

    expect(results.filter((result) => result === "conflict")).toHaveLength(1);
    const winner =
      requests[results.findIndex((result) => result !== "conflict")];
    expect(results).toContainEqual({
      mutationId: winner.mutationId,
      version: 1,
    });
    expect(await readStoredShoot(target)).toMatchObject({
      __v: 1,
      scoredCount: 1,
    });
    expect(
      (await readStoredShoot(target))?.participants[0].scores[0].score,
    ).toBe(winner.score);
  });

  it("invalidates a pending score retry after finishing and reopening", async () => {
    const shoot = await create();
    const target = { shootId: shoot.id, userId: creatorId };
    const request = {
      ...target,
      participantId: shoot.participants[0].id,
      roundNumber: 1,
      score: 12,
      ...scoreMutation(0),
    };
    await updateRound(request);
    await updateShoot({ ...target, completed: true, expectedVersion: 1 });

    await expect(updateRound(request)).resolves.toBe("conflict");
    await expect(
      updateRound({ ...request, ...scoreMutation(2) }),
    ).resolves.toBe("conflict");
    expect(
      await db
        .select({ version: shoots.version, mutationId: shoots.lastMutationId })
        .from(shoots),
    ).toEqual([{ version: 2, mutationId: null }]);

    await updateShoot({ ...target, completed: false, expectedVersion: 2 });
    await expect(updateRound(request)).resolves.toBe("conflict");
    expect(await readStoredShoot(target)).toMatchObject({
      __v: 3,
      completed: false,
      scoredCount: 1,
    });
  });

  it("rejects out-of-scope scores without modifying any shoot", async () => {
    const shoot = await create();
    const otherShoot = await create();
    await changeRoster(shoot.id, (roster) => {
      roster[0].scores = roster[0].scores.filter(
        ({ roundNumber }) => roundNumber !== 2,
      );
    });
    const target = {
      shootId: shoot.id,
      userId: creatorId,
      participantId: shoot.participants[0].id,
      roundNumber: 1,
      score: 12,
      ...scoreMutation(0),
    };
    for (const changes of [
      { shootId: missingId },
      { userId: outsiderId },
      { participantId: missingId },
      { participantId: otherShoot.participants[0].id },
      { roundNumber: 2 },
      { roundNumber: 99 },
      { roundNumber: Number.MAX_SAFE_INTEGER },
    ]) {
      expect(await updateRound({ ...target, ...changes })).toBeNull();
    }

    expect(await readStoredShoot(target)).toMatchObject({
      scoredCount: 0,
      updatedAt: shoot.updatedAt,
    });
    expect(await readStoredShoot({ shootId: otherShoot.id })).toMatchObject({
      scoredCount: 0,
    });
  });

  it("edits a present station while preserving a sparse roster score array", async () => {
    const shoot = await create();
    await changeRoster(shoot.id, (roster) => {
      roster[0].scores = roster[0].scores.filter(
        ({ roundNumber }) => roundNumber !== 2,
      );
    });
    const request = {
      shootId: shoot.id,
      userId: creatorId,
      participantId: shoot.participants[0].id,
      roundNumber: 3,
      score: 9.5,
      ...scoreMutation(0),
    };

    await expect(updateRound(request)).resolves.toEqual({
      mutationId: request.mutationId,
      version: 1,
    });
    expect((await readStoredShoot(request))?.participants[0].scores).toEqual([
      {
        id: shoot.participants[0].scores[0].id,
        roundNumber: 1,
        score: null,
        scoredAt: null,
      },
      {
        id: shoot.participants[0].scores[2].id,
        roundNumber: 3,
        score: 9.5,
        scoredAt: expect.any(String),
      },
      ...shoot.participants[0].scores.slice(3),
    ]);
  });

  it("deletes only the creator's shoot and its stored roster", async () => {
    const shoot = await create();
    const target = { shootId: shoot.id, userId: creatorId, expectedVersion: 0 };

    expect(await deleteShoot({ ...target, userId: archerId })).toBe(
      "not-found",
    );
    expect(await deleteShoot({ ...target, expectedVersion: 1 })).toBe(
      "conflict",
    );
    expect(await deleteShoot(target)).toBe("deleted");
    expect(await deleteShoot(target)).toBe("not-found");
    expect(await readStoredShoot(target)).toBeNull();
    expect(await db.select().from(shoots)).toEqual([]);
  });

  it("prevents a deleted creator from writing to a retained shared shoot", async () => {
    const shoot = await create({ participants: [{ userId: archerId }] });
    const formerCreator = shoot.participants.find(
      ({ user }) => user === creatorId,
    )!;
    await changeRoster(shoot.id, (roster) => {
      const participant = roster.find(({ id }) => id === formerCreator.id)!;
      participant.userId = null;
      participant.guestName = "Former creator";
      participant.guestNameNormalized = "former creator";
    });
    await db.delete(users).where(eq(users.id, creatorId));
    const target = { shootId: shoot.id, userId: creatorId, expectedVersion: 0 };

    expect(await updateShoot({ ...target, notes: "Changed" })).toBe(
      "not-found",
    );
    expect(
      await updateRound({
        ...target,
        participantId: formerCreator.id,
        roundNumber: 1,
        score: 10,
        ...scoreMutation(0),
      }),
    ).toBeNull();
    expect(await deleteShoot(target)).toBe("not-found");
    expect(await readStoredShoot(target)).toMatchObject({
      createdBy: creatorId,
      scoredCount: 0,
    });
  });
});

it("keeps both arrows through retry, reload, correction and clearing", async () => {
  const shoot = await historicalTwoArrowShoot();
  expect(shoot.totalStations).toBe(24);
  const target = { shootId: shoot.id, userId: creatorId, participantId: shoot.participants[0].id, roundNumber: 1 };
  const read = () => readStoredShoot(target);
  const first = { ...target, ...scoreMutation(0), arrowNumber: 1, score: 10 };
  for (const arrowNumber of [undefined, 0, 1.5, 3]) {
    expect(await updateRound({ ...first, arrowNumber })).toBe("invalid-arrow");
  }
  expect(await updateRound({ ...first, score: 20 })).toBe("invalid-arrow");
  const receipt = await updateRound(first);
  expect(receipt).toEqual({ mutationId: first.mutationId, version: 1 });
  expect(await updateRound(first)).toEqual(receipt);
  expect((await read())?.participants[0].scores[0]).toMatchObject({ arrows: [10, null], score: null });

  const second = { ...target, arrowNumber: 2 };
  await updateRound({ ...second, ...scoreMutation(1), score: 8 });
  const complete = await read();
  expect(complete?.participants[0].scores[0]).toMatchObject({ arrows: [10, 8], score: 18 });
  expect(complete?.participants[0]).toMatchObject({ scoredCount: 1, totalScore: 18 });
  await updateRound({ ...second, ...scoreMutation(2), score: 0 });
  expect((await read())?.participants[0].scores[0]).toMatchObject({ arrows: [10, 0], score: 10 });
  await updateRound({ ...second, ...scoreMutation(3), score: null });
  const cleared = await read();
  expect(cleared?.participants[0].scores[0]).toMatchObject({ arrows: [10, null], score: null });
  expect(cleared?.participants[0]).toMatchObject({ scoredCount: 0, totalScore: 0 });
});

it("preserves an older station total until explicitly cleared", async () => {
  const shoot = await historicalTwoArrowShoot();
  await changeRoster(shoot.id, ([archer]) => { archer.scores[0].score = 18; });
  const target = { shootId: shoot.id, userId: creatorId, participantId: shoot.participants[0].id, roundNumber: 1, arrowNumber: 1 };
  expect(await updateRound({ ...target, ...scoreMutation(0), score: 10 })).toBe("invalid-arrow");
  const saved = await readStoredShoot(target);
  expect(saved?.__v).toBe(0);
  expect(saved?.participants[0].scores[0].score).toBe(18);
  await updateRound({ ...target, ...scoreMutation(0), score: null });
  await updateRound({ ...target, ...scoreMutation(1), score: 10 });
  expect((await readStoredShoot(target))?.participants[0].scores[0]).toMatchObject({ arrows: [10, null], score: null });
});
