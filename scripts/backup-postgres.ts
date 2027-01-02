import { mkdirSync, renameSync } from "node:fs";
import { runPostgres } from "./postgres-tools";

// Keep the dump private.
process.umask(0o077);
mkdirSync("backups", { recursive: true });
const output = "backups/archery-" + new Date().toISOString().replaceAll(":", "-") + ".dump";
runPostgres("pg_dump", ["--format=custom", "--file", output + ".partial"]);
renameSync(output + ".partial", output);
console.log("Backup written to", output);
