/** @jest-environment node */
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { ObjectId } from "mongodb";
import * as schema from "../src/db/schema";
import { emptySnapshot, mapUser } from "./mongo-snapshot";
import { snapshotDigest, stageSnapshot } from "./stage-snapshot";

it.each([false, true])("upgrades the original schema without hiding pre-existing drift (drift=%s)", async drift => {
  const client = new PGlite();
  try {
    await client.exec(readFileSync("drizzle/0000_archery.sql", "utf8"));
    const db = drizzle(client, { schema });
    const data = emptySnapshot();
    // ID timestamp in 2020, between the two known creation dates.
    const missingDate = mapUser({ _id: new ObjectId("5e0be1000000000000000001") });
    const later = mapUser({ _id: new ObjectId(), createdAt: new Date("2022-01-01") });
    const earlier = mapUser({ _id: new ObjectId(), createdAt: new Date("2019-01-01") });
    const assigned = mapUser({ _id: new ObjectId(), userNumber: 8 });
    data.users.push(later, earlier, missingDate, assigned);
    const shoot = {
      id: new ObjectId().toHexString(), createdBy: earlier.id, clubId: "test", totalStations: 1,
      version: 0, schemaVersion: 1, notes: null, completed: false, completedAt: null,
      createdAt: new Date(), updatedAt: new Date(),
    };
    const legacy = { ...data, shoots: [shoot] };
    const original = snapshotDigest(legacy as typeof data);
    data.shoots.push({ ...shoot, lastMutationId: null });
    for (const user of data.users) {
      await client.query("insert into users(id, created_at, updated_at, user_number) values ($1,$2,null,$3)",
        [user.id, user.createdAt, user.userNumber]);
    }
    await client.query("insert into shoots(id, created_by, club_id, total_stations, created_at, updated_at) values ($1,$2,$3,1,$4,$5)",
      [shoot.id, shoot.createdBy, shoot.clubId, shoot.createdAt, shoot.updatedAt]);
    await client.query("insert into mongo_archive.import_state values ('staged',$1)", [original]);
    if (drift) await client.exec("update users set name = 'Independent'");
    await client.exec(readFileSync("drizzle/0001_user_numbers.sql", "utf8"));
    await client.exec(readFileSync("drizzle/0002_score_receipt.sql", "utf8"));
    expect(snapshotDigest({ ...data, shoots: await db.select().from(schema.shoots) })).toBe(original);
    expect(await db.select().from(schema.importState)).toEqual([
      { id: "staged", digest: original, legacyNumbering: true },
    ]);
    const result = await db.select().from(schema.users).orderBy(schema.users.userNumber);
    expect(result.map(u => [u.id, u.userNumber])).toEqual([
      [assigned.id, 8], [earlier.id, 9], [missingDate.id, 10], [later.id, 11],
    ]);
    const changed = { ...data, users: [earlier, assigned] };
    if (drift) {
      const matching = { ...data, users: data.users.map(u => ({ ...u, name: "Independent" })) };
      await expect(stageSnapshot(db, matching, "verify")).rejects.toThrow("baseline");
      await expect(stageSnapshot(db, changed, "refresh")).rejects.toThrow("independent changes");
    } else {
      await expect(stageSnapshot(db, data, "verify")).resolves.toBe("verified");
      await stageSnapshot(db, changed, "refresh");
      expect((await db.select().from(schema.importState))[0].legacyNumbering).toBe(false);
      await expect(stageSnapshot(db, changed, "verify")).resolves.toBe("verified");
      await client.exec("update shoots set last_mutation_id = 'independent'");
      await expect(stageSnapshot(db, data, "refresh")).rejects.toThrow("independent changes");
      const [next] = await db.insert(schema.users).values({ name: "Next" }).returning();
      expect(next.userNumber).toBe(12);
    }
  } finally {
    await client.close();
  }
}, 20000);
