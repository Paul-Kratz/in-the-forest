import { loadEnvConfig } from "@next/env";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { MigrationError, readSnapshot } from "./mongo-snapshot";
import { stageSnapshot } from "./stage-snapshot";

async function main() {
  loadEnvConfig(process.cwd());
  const { MONGODB_URI, DATABASE_URL_UNPOOLED: url } = process.env;
  const args = process.argv.slice(2).join(" ");
  const mode = args === "--verify" ? "verify" : args === "--stage" ? "stage"
    : args === "--refresh-staging --writes-paused" ? "refresh" : null;
  if (!mode) throw new MigrationError("Choose --stage, --verify or --refresh-staging --writes-paused");
  if (!MONGODB_URI || !url || new URL(url).hostname.includes("-pooler.") || new URL(url).pathname !== "/archery") {
    throw new MigrationError("Set MONGODB_URI and a direct DATABASE_URL_UNPOOLED for archery");
  }
  const source = await readSnapshot(MONGODB_URI);
  console.log("Snapshot counts", Object.fromEntries(Object.entries(source).map(([k, v]) => [k, v.length])));
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    const target = await pool.query("select current_database() as name");
    if (target.rows[0].name !== "archery") throw new MigrationError("Unexpected target database");
    console.log(await stageSnapshot(drizzle(pool), source, mode));
  } finally {
    await pool.end();
  }
}

// Driver errors can contain credentials, query parameters and personal data.
main().catch(error => {
  console.error(error instanceof MigrationError ? error.message : "Migration failed", error.name, error.cause?.code ?? error.code);
  process.exitCode = 1;
});
