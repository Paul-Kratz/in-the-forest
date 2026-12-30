/** @jest-environment node */

import { newId, shoots, users } from "@/db/schema";
import { closeDb, db, resetDb } from "@/db/testDb";
import { listUsers } from "./users";

jest.mock("@/db/client", () => jest.requireActual("@/db/testDb"));

beforeEach(resetDb);
afterAll(closeDb);

const participant = (userId: string | null) => ({
  id: newId(),
  userId,
  guestName: userId ? null : "Guest",
  guestNameNormalized: userId ? null : "guest",
  pegColor: null,
  joinedAt: "2024-01-01T00:00:00.000Z",
  scores: [],
});

it("ranks registered companions by shared shoots without including profile photos", async () => {
  const [me, alex, robin, other] = await db
    .insert(users)
    .values([
      { name: "Me" },
      { name: "Alex" },
      { name: "Robin", image: "/robin.jpg" },
      { name: "Other", image: "/other.jpg" },
    ])
    .returning();
  const club = { clubId: "carrowmore", totalStations: 18 };
  await db.insert(shoots).values([
    { ...club, createdBy: me.id, participants: [me.id, alex.id, robin.id, null].map(participant) },
    { ...club, createdBy: robin.id, participants: [robin.id, me.id].map(participant) },
    { ...club, createdBy: me.id, participants: [participant(other.id)] },
  ]);

  const result = await listUsers(me.id);

  expect(result.companions).toEqual([
    {
      id: robin.id,
      name: "Robin",
      userNumber: robin.userNumber,
      sharedShoots: 2,
    },
    {
      id: alex.id,
      name: "Alex",
      userNumber: alex.userNumber,
      sharedShoots: 1,
    },
  ]);
  expect(result.users).toHaveLength(4);
  expect(result.users).toContainEqual({
    id: other.id,
    name: "Other",
    userNumber: other.userNumber,
  });
  expect((await listUsers(other.id)).companions).toEqual([]);
});

it("limits suggestions to five and breaks ties by member number", async () => {
  const archers = await db
    .insert(users)
    .values([1, 7, 6, 5, 4, 3, 2].map((userNumber) => ({ userNumber })))
    .returning();
  const [me] = archers;
  await db.insert(shoots).values({
    createdBy: me.id,
    clubId: "carrowmore",
    totalStations: 18,
    participants: archers.map(({ id }) => participant(id)),
  });

  const { companions } = await listUsers(me.id);
  expect(companions.map((user) => user.userNumber)).toEqual([2, 3, 4, 5, 6]);
});
