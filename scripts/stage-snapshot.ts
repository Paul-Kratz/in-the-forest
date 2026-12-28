import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../src/db/schema";
import { emptySnapshot, MigrationError, type Snapshot } from "./mongo-snapshot";
import { resolveUserNumbers } from "./user-numbers";

type Table = keyof Snapshot;
const tables = Object.keys(emptySnapshot()) as Table[];

export function snapshotDigest(data: Snapshot) {
  const hash = createHash("sha256");
  for (const name of tables) {
    // Canonical key/row order makes this independent of query ordering.
    // Date and Buffer serialize to ISO milliseconds and byte arrays respectively.
    const rows = data[name].map(row => JSON.stringify(
      Object.fromEntries(Object.entries(row)
        // Preserve pre-0002 baselines while still detecting a real score receipt.
        .filter(([key, value]) => !(name === "shoots" && key === "lastMutationId" && value === null))
        .sort(([a], [b]) => a.localeCompare(b, "en"))),
    )).sort();
    hash.update(JSON.stringify([name, rows]));
  }
  return hash.digest("hex");
}

export async function stageSnapshot<T extends PgQueryResultHKT, S extends Record<string, unknown>>(db: PgDatabase<T, S>, data: Snapshot, mode: "stage" | "verify" | "refresh") {
  return db.transaction(async tx => {
    if (mode !== "verify") {
      await tx.execute(sql`lock table mongo_archive.import_state, mongo_archive.user_numbers, users, accounts, sessions,
        verification_tokens, shoots, shoot_participants, scores, mongo_archive.documents
        in exclusive mode nowait`);
    }
    async function readTarget() {
      const rows = emptySnapshot();
      for (const name of tables) {
        Object.assign(rows, { [name]: await tx.select().from(schema[name]) });
      }
      return rows;
    }
    const current = await readTarget();
    const existing = snapshotDigest(current);
    const [state] = await tx.select().from(schema.importState);
    const reservations = await tx.select().from(schema.importedUserNumbers);
    const byId = new Map(reservations.map(row => [row.userId, row]));
    const allReserved = current.users.every(user => byId.get(user.id)?.userNumber === user.userNumber);

    // A 0000 marker hashes the original nulls. Reconstruct them only for the
    // exact numbers issued by 0001, never for a changed or unreserved account.
    let baseline = existing;
    if (state?.legacyNumbering && allReserved) {
      baseline = snapshotDigest({
        ...current,
        users: current.users.map(user => byId.get(user.id)?.backfilled
          ? { ...user, userNumber: null } : user),
      });
    }
    const clean = state?.id === "staged" && allReserved && state.digest === baseline;
    if (mode === "refresh" && !clean) {
      throw new MigrationError("Target has independent changes. Refusing to replace data.");
    }

    const [sequence] = await tx.select({ next: sql<string>`last_value + is_called::int` })
      .from(sql`public.users_user_number_seq`);
    const next = Number(sequence.next);
    const planned = resolveUserNumbers(data.users, reservations, next, mode === "verify");
    const resolved = { ...data, users: planned.users };
    const expected = snapshotDigest(resolved);
    async function advanceSequence() {
      if (next === planned.next) return;
      if (mode === "verify") throw new MigrationError("User number sequence is behind existing users");
      // RESTART rolls back with this transaction. Only validated integers are used.
      await tx.execute(sql`alter sequence public.users_user_number_seq restart with ${sql.raw(String(planned.next))}`);
    }

    if (existing === expected && !planned.additions.length) {
      if (state && !clean) throw new MigrationError("Source matches but staging baseline has independent changes");
      await advanceSequence();
      return "verified";
    }
    if (mode === "verify") throw new MigrationError("Target differs from the source snapshot");
    if (mode === "refresh") {
      // Only a previously staged, unchanged copy may be replaced. The same
      // transaction checks the full replacement before making it visible.
      for (const name of [...tables].reverse()) await tx.delete(schema[name]);
      await tx.delete(schema.importState);
    } else if (state || tables.some(name => current[name].length)) {
      throw new MigrationError("Nonempty target. Verify before any pre-cutover refresh.");
    }
    for (const name of tables) {
      const rows = resolved[name];
      for (let offset = 0; offset < rows.length; offset += 250) {
        await tx.insert(schema[name]).values(rows.slice(offset, offset + 250));
      }
    }
    if (snapshotDigest(await readTarget()) !== expected) {
      throw new MigrationError("Postgres readback mismatch. Rolling back import.");
    }
    if (planned.additions.length) {
      await tx.insert(schema.importedUserNumbers).values(planned.additions);
    }
    await advanceSequence();
    await tx.insert(schema.importState).values({ id: "staged", digest: expected });
    return "staged and verified";
  }, { isolationLevel: "repeatable read", accessMode: mode === "verify" ? "read only" : "read write" });
}
