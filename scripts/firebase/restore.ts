import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../../src/db/schema";
import { postgresBin } from "../postgres-tools";

const tables = ["accounts", "scoring_formats", "shoots", "users"] as const;
const constraints = [
  "accounts_pkey",
  "accounts_provider_provider_account_id_unique",
  "accounts_user_id_users_id_fk",
  "scoring_formats_pkey",
  "shoots_pkey",
  "users_pkey",
  "users_email_unique",
  "users_user_number_unique",
];

export class RestoreError extends Error {}

/** Restore the migration tables from a trusted local archery dump into an in-memory database. */
export async function restore(file: string) {
  const dump = resolve(file);
  const binary = postgresBin("pg_restore");
  function readArchive(args: string[], input?: string) {
    return execFileSync(binary, [...args, dump], {
      encoding: "utf8",
      env: { LC_ALL: "C", NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH },
      input,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"],
    });
  }

  const outputOptions = ["--file=-", "--no-owner", "--no-acl", "--no-tablespaces", "--no-comments"];
  function readSchema(section: "pre-data" | "post-data") {
    // These are psql commands added by pg_restore, not SQL understood by PGlite.
    return readArchive([...outputOptions, "--schema=public", `--section=${section}`])
      .replace(/^\\(?:un)?restrict [^\n]*$/gm, "");
  }

  const client = new PGlite();
  let step = "checking the archive header";
  try {
    const list = readArchive(["--list"]);
    if (!/^; +dbname: archery$/m.test(list) || !/^; +Format: CUSTOM$/m.test(list)) {
      throw new Error();
    }

    step = "reading the migration data and user number sequence";
    const entries = list.split("\n").filter(line =>
      /^\d+; \d+ \d+ (?:TABLE DATA public (?:accounts|scoring_formats|shoots|users)|SEQUENCE SET public users_user_number_seq) /.test(line));
    const data = readArchive([...outputOptions, "--data-only", "--use-list=/dev/stdin"], entries.join("\n") + "\n");
    const copies = [...data.matchAll(/^COPY public\.(accounts|scoring_formats|shoots|users)( \([A-Za-z0-9_", ]+\)) FROM stdin;\n([\s\S]*?)^\\\.$/gm)];
    const sequence = [...data.matchAll(/^SELECT pg_catalog\.setval\('public\.users_user_number_seq', (\d+), (true|false)\);$/gm)];
    if (copies.length !== tables.length || sequence.length !== 1 ||
      !tables.every(table => copies.some(copy => copy[1] === table))) {
      throw new Error();
    }
    const lastValue = Number(sequence[0][1]);
    const isCalled = sequence[0][2] === "true";
    if (!Number.isSafeInteger(lastValue) || lastValue < 1) throw new Error();

    step = "restoring the table schema";
    await client.exec(readSchema("pre-data"));
    const counts = new Map<string, number>();
    for (const [, table, columns, rows] of copies) {
      step = `restoring and counting ${table}`;
      const count = rows.split("\n").length - 1;
      const [copied] = await client.exec(`COPY public.${table}${columns} FROM '/dev/blob'`, {
        blob: new Blob([rows]),
      });
      if (copied.rowCount !== count) throw new Error();
      counts.set(table, count);
    }

    step = "restoring and checking the user number sequence";
    await client.query("select pg_catalog.setval('public.users_user_number_seq', $1::bigint, $2::boolean)",
      [lastValue, isCalled]);
    const { rows: [state] } = await client.query<{ last_value: string; is_called: boolean }>(
      "select last_value::text, is_called from public.users_user_number_seq");
    if (Number(state.last_value) !== lastValue || state.is_called !== isCalled) throw new Error();

    step = "restoring and validating the table constraints";
    await client.exec(readSchema("post-data"));
    const { rows: validated } = await client.query<{ conname: string }>(
      "select conname from pg_catalog.pg_constraint where connamespace = 'public'::regnamespace and convalidated");
    if (!constraints.every(name => validated.some(row => row.conname === name))) throw new Error();

    step = "reading the restored rows and checking counts";
    await client.exec("set search_path = public");
    const db = drizzle(client);
    const [users, accounts, shoots, formats] = await Promise.all([
      db.select().from(schema.users),
      db.select({
        userId: schema.accounts.userId,
        provider: schema.accounts.provider,
        providerAccountId: schema.accounts.providerAccountId,
      }).from(schema.accounts),
      db.select().from(schema.shoots),
      db.select().from(schema.scoringFormats),
    ]);
    if (counts.get("users") !== users.length || counts.get("accounts") !== accounts.length ||
      counts.get("shoots") !== shoots.length || counts.get("scoring_formats") !== formats.length) {
      throw new Error();
    }
    return { users, accounts, shoots, formats, nextNumber: lastValue + Number(isCalled) };
  } catch {
    // PostgreSQL errors may include source rows or COPY data.
    throw new RestoreError(`Local archery restore failed while ${step}`);
  } finally {
    await client.close();
  }
}
