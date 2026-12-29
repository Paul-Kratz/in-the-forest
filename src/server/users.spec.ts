/** @jest-environment node */

import { participants, shoots, users } from "@/db/schema";
import { closeDb, db, resetDb } from "@/db/testDb";
import { listUsers } from "./users";

jest.mock("@/db/client", () => jest.requireActual("@/db/testDb"));

beforeEach(resetDb);
afterAll(closeDb);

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
  const [first, second, tracked] = await db
    .insert(shoots)
    .values([
      { ...club, createdBy: me.id },
      { ...club, createdBy: robin.id },
      { ...club, createdBy: me.id },
    ])
    .returning();
  await db.insert(participants).values([
    { shootId: first.id, position: 0, userId: me.id },
    { shootId: first.id, position: 1, userId: alex.id },
    { shootId: first.id, position: 2, userId: robin.id },
    { shootId: first.id, position: 3, guestName: "Guest" },
    { shootId: second.id, position: 0, userId: robin.id },
    { shootId: second.id, position: 1, userId: me.id },
    { shootId: tracked.id, position: 0, userId: other.id },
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
  const [shoot] = await db
    .insert(shoots)
    .values({ createdBy: me.id, clubId: "carrowmore", totalStations: 18 })
    .returning();
  await db.insert(participants).values(
    archers.map(({ id }, position) => ({ shootId: shoot.id, userId: id, position })),
  );

  const { companions } = await listUsers(me.id);
  expect(companions.map((user) => user.userNumber)).toEqual([2, 3, 4, 5, 6]);
});
