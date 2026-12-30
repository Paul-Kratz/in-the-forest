import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "./schema";

const client = new PGlite();
export const db = drizzle(client, { schema });
let migrated = false;

export async function resetDb() {
  if (!migrated) {
    await migrate(db, { migrationsFolder: "drizzle" });
    migrated = true;
  }
  await client.exec("TRUNCATE users, shoots, verification_tokens RESTART IDENTITY CASCADE");
}

export async function closeDb() {
  await client.close();
}
