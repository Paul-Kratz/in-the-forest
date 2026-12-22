import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "@/db/schema";

function createPool() {
  const connectionString = process.env.DATABASE_URL;
  // Next imports route modules at build time, before runtime secrets are available.
  if ((!connectionString && process.env.NEXT_PHASE !== "phase-production-build")
    || (connectionString && !URL.canParse(connectionString))) {
    throw new Error("Missing or invalid DATABASE_URL");
  }
  const pool = new Pool({ connectionString, max: 5, connectionTimeoutMillis: 10000 });
  pool.on("error", () => console.error("Postgres idle connection error"));
  return pool;
}

const cache = globalThis as typeof globalThis & { archeryPool?: Pool };
const pool = cache.archeryPool ?? createPool();
if (process.env.NODE_ENV === "development") cache.archeryPool = pool;
export const db = drizzle(pool, { schema });
