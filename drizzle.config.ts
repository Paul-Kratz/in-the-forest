import { loadEnvConfig } from "@next/env";
import { defineConfig } from "drizzle-kit";

loadEnvConfig(process.cwd());
const url = process.env.DATABASE_URL_UNPOOLED;
if (url && (!URL.canParse(url) || new URL(url).hostname.includes("-pooler."))) {
  throw new Error("Use a direct connection for schema migrations");
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  schemaFilter: ["public"],
  out: "./drizzle",
  ...(url && { dbCredentials: { url } }),
});
