import { db } from "./emulator";
import { formats } from "../../src/lib/scoringFormats";

async function seed() {
  const batch = db.batch();
  for (const format of formats) batch.create(db.collection("scoringFormats").doc(format.id), format);
  await batch.commit();
  await db.terminate();
}

void seed();
