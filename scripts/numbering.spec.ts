/** @jest-environment node */
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const schema = () => readFileSync("drizzle/0000_archery.sql", "utf8");
const upgrade = () => readFileSync("drizzle/0001_user_numbers.sql", "utf8");

it("upgrades user numbers while preserving assigned values and ordering dated and undated users", async () => {
  const client = new PGlite();
  try {
    await client.exec(schema());
    // The undated user's original ID places them between 2019 and 2022.
    await client.exec(`
      insert into users(id, name, created_at, user_number) values
        ('a', 'Assigned', '2020-01-01', 42),
        ('b', 'Later', '2022-01-01', null),
        ('600000000000000000000003', 'Undated', null, null),
        ('d', 'Earlier', '2019-01-01', null);
      insert into shoots(id, created_by, club_id, total_stations)
        values ('existing', 'd', 'carrowmore', 18);
    `);

    await client.exec(upgrade());
    await client.exec(readFileSync("drizzle/0002_score_receipt.sql", "utf8"));
    const shoots = await client.query("select id, last_mutation_id from shoots");
    expect(shoots.rows).toEqual([{ id: "existing", last_mutation_id: null }]);
    const { rows } = await client.query(
      "select name, user_number from users order by user_number",
    );
    expect(rows).toEqual([
      { name: "Assigned", user_number: 42 },
      { name: "Earlier", user_number: 43 },
      { name: "Undated", user_number: 44 },
      { name: "Later", user_number: 45 },
    ]);
    const next = await client.query<{ user_number: number }>(
      "insert into users(id, name) values ('000000000000000000000005', 'Next') returning user_number",
    );
    expect(next.rows[0].user_number).toBe(46);
  } finally {
    await client.close();
  }
}, 20000);

it("allocates sequential numbers and does not reuse a deleted number", async () => {
  const client = new PGlite();
  try {
    await client.exec(schema());
    await client.exec(upgrade());
    const created = await client.query<{ user_number: number }>(
      "insert into users(id, name) values ('a', 'A'), ('b', 'B'), ('c', 'C') returning user_number",
    );
    expect(created.rows.map(row => row.user_number)).toEqual([1, 2, 3]);
    await client.query("delete from users where user_number = 3");
    const next = await client.query<{ user_number: number }>(
      "insert into users(id, name) values ('d', 'D') returning user_number",
    );
    expect(next.rows[0].user_number).toBe(4);
  } finally {
    await client.close();
  }
}, 20000);
