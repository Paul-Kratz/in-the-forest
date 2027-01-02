// ARCHERY_BACKUP=backups/archery-<timestamp>.dump yarn firebase:import
// This starts fresh emulators, imports, verifies and stops. For a separately running
// emulator pair, use the same ARCHERY_BACKUP with yarn firebase:compare (read only).
import { realpathSync } from "node:fs";
import { dirname } from "node:path";
import * as emulator from "./emulator";
import { migrate, MigrationError } from "./migration";
import { restore, RestoreError } from "./restore";

async function run() {
  const file = process.env.ARCHERY_BACKUP;
  const args = process.argv.slice(2);
  if (!file || !/^backups\/archery-[\dTZ.:-]+\.dump$/.test(file) ||
      dirname(realpathSync(file)) !== realpathSync("backups") ||
      (args.length && args.join(" ") !== "--compare")) {
    throw new MigrationError("Set ARCHERY_BACKUP=backups/archery-<timestamp>.dump. Optional flag: --compare");
  }
  const source = await restore(file);
  await migrate(emulator, source, args.includes("--compare"));
}

run().catch(error => {
  console.error(error instanceof MigrationError || error instanceof RestoreError
    ? error.message : "Check the backup path and local emulators");
  process.exitCode = 1;
}).finally(() => emulator.db.terminate());
