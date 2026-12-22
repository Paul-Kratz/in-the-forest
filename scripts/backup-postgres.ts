import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync } from "node:fs";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());
const connection = process.env.DATABASE_URL_UNPOOLED;
if (!connection || !URL.canParse(connection)) throw new Error("Missing or invalid DATABASE_URL_UNPOOLED");
const url = new URL(connection);
if (url.hostname.includes("-pooler.") || url.pathname !== "/archery") {
  throw new Error("Use a direct connection to archery for backups");
}

// Keep the password out of the process list and the dump private.
process.umask(0o077);
mkdirSync("backups", { recursive: true });
const output = "backups/archery-" + new Date().toISOString().replaceAll(":", "-") + ".dump";
const password = decodeURIComponent(url.password);
url.password = "";
if (url.searchParams.get("sslmode") === "verify-full" && !url.searchParams.has("sslrootcert") && !process.env.PGSSLROOTCERT) {
  url.searchParams.set("sslrootcert", "system");
}
const tools = ["/opt/homebrew/opt/libpq/bin/", "/usr/local/opt/libpq/bin/"];
const pgDump = (tools.find(dir => existsSync(dir + "pg_dump")) ?? "") + "pg_dump";
const result = spawnSync(pgDump, [
  "--no-password", "--format=custom", "--file", output + ".partial", "--dbname", url.href,
], { env: { ...process.env, PGPASSWORD: password }, stdio: "inherit" });
if (result.status !== 0) throw new Error("Backup failed. Check pg_dump and the direct connection.");
renameSync(output + ".partial", output);
console.log("Backup written to", output);
