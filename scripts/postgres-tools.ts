import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { loadEnvConfig } from "@next/env";

type Tool = "pg_dump" | "pg_restore";

export function postgresBin(tool: Tool) {
  const paths = ["/opt/homebrew/opt/libpq/bin/", "/usr/local/opt/libpq/bin/"];
  return (paths.find(dir => existsSync(dir + tool)) ?? "") + tool;
}

export function runPostgres(tool: Tool, args: string[], input?: string) {
  loadEnvConfig(process.cwd());
  const variable = tool === "pg_restore" ? "EMPTY_RESTORE_DATABASE" : "DATABASE_URL_UNPOOLED";
  const url = URL.parse(process.env[variable] ?? "");
  if (!url?.hostname || /-pooler\./i.test(url.searchParams.getAll("host").at(-1) ?? url.hostname)) {
    throw new Error(`Set ${variable} to a direct PostgreSQL URL`);
  }
  if (url.searchParams.has("password") || url.searchParams.has("sslpassword")) {
    throw new Error(`Use the standard Neon connection string for ${variable}`);
  }

  // Keep the password out of command arguments.
  const password = decodeURIComponent(url.password);
  url.password = "";

  execFileSync(postgresBin(tool), ["--no-password", "--dbname", url.href, ...args], {
    input,
    stdio: ["pipe", "inherit", "inherit"],
    env: { PATH: process.env.PATH, NODE_ENV: process.env.NODE_ENV, PGPASSWORD: password, PGSSLROOTCERT: "system" },
  });
}
