import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { postgresBin, runPostgres } from "./postgres-tools";

const file = process.argv[2];
if (process.argv.length !== 3 || !file.endsWith(".dump")) {
  throw new Error("Usage: yarn restore:db backups/<filename>.dump");
}

// Neon manages cloud_admin's default privileges. Keep the app's grants.
const dump = resolve(file);
const list = execFileSync(postgresBin("pg_restore"), ["--list", dump], { encoding: "utf8" });
const entries = list.split("\n").filter(line => !/^\d+; \d+ \d+ DEFAULT ACL .* cloud_admin$/.test(line));
runPostgres("pg_restore", ["--single-transaction", "--no-owner", "--use-list=/dev/stdin", dump], entries.join("\n"));
console.log("Restored", file);
