import { accounts, sessions, users, verificationTokens } from "@/db/schema";
import type * as schema from "@/db/schema";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

export function createAuthAdapter(db: PgDatabase<PgQueryResultHKT, typeof schema>) {
  return DrizzleAdapter(db, {
    usersTable: users,
    accountsTable: accounts,
    sessionsTable: sessions,
    verificationTokensTable: verificationTokens,
  });
}
