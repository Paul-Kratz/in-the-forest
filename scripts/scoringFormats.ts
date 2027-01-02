import { loadEnvConfig } from "@next/env";
import { drizzle } from "drizzle-orm/node-postgres";
import { scoringFormats } from "../src/db/schema";
import { formats } from "../src/lib/scoringFormats";

async function seed() {
  loadEnvConfig(process.cwd());

  const url = process.env.DATABASE_URL_UNPOOLED;

  if (!url || new URL(url).hostname.includes("-pooler.")) {
    throw new Error("Missing direct database connection");
  }

  const db = drizzle(url);

  try {
    const inserted = await db
      .insert(scoringFormats)
      .values(formats)
      .onConflictDoNothing({ target: scoringFormats.id })
      .returning({ id: scoringFormats.id });

    console.log("Formats added:", inserted.length);
  } finally {
    await db.$client.end();
  }
}

seed().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
