import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import {
  check,
  customType,
  doublePrecision,
  index,
  integer,
  boolean,
  pgSchema,
  pgSequence,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import type { AdapterAccountType } from "next-auth/adapters";

// Routes and saved links use the same 24 hexadecimal characters as Mongo ObjectIds.
export const newId = () => randomBytes(12).toString("hex");
const id = () => text("id").primaryKey().$defaultFn(newId);
const instant = (name: string) =>
  timestamp(name, { withTimezone: true, precision: 3 });

export const userNumberSequence = pgSequence("users_user_number_seq", {
  maxValue: 2147483647,
});

export const users = pgTable("users", {
  id: id(),
  name: text("name"),
  email: text("email").unique(),
  emailVerified: instant("email_verified"),
  image: text("image"),
  userNumber: integer("user_number")
    .default(sql`nextval('public.users_user_number_seq'::regclass)`)
    .notNull()
    .unique(),
  createdAt: instant("created_at").defaultNow(),
  updatedAt: instant("updated_at").defaultNow(),
});

export const accounts = pgTable(
  "accounts",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").$type<AdapterAccountType>().notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("provider_account_id").notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
  },
  (t) => [unique().on(t.provider, t.providerAccountId), index().on(t.userId)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").notNull().unique().$defaultFn(newId),
    sessionToken: text("session_token").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expires: instant("expires").notNull(),
  },
  (t) => [index().on(t.userId)],
);

export const verificationTokens = pgTable(
  "verification_tokens",
  {
    id: id(),
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: instant("expires").notNull(),
  },
  (t) => [unique().on(t.identifier, t.token)],
);

export const shoots = pgTable(
  "shoots",
  {
    id: id(),
    schemaVersion: integer("schema_version").notNull().default(1),
    version: integer("version").notNull().default(0),
    lastMutationId: text("last_mutation_id"),
    // A shared shoot retains its historical creator even after account deletion.
    createdBy: text("created_by").notNull(),
    clubId: text("club_id").notNull(),
    totalStations: integer("total_stations").notNull(),
    completed: boolean("completed").notNull().default(false),
    notes: text("notes"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
    completedAt: instant("completed_at"),
  },
  (t) => [index().on(t.createdBy, t.createdAt)],
);

export const participants = pgTable(
  "shoot_participants",
  {
    id: id(),
    shootId: text("shoot_id")
      .notNull()
      .references(() => shoots.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    userId: text("user_id").references(() => users.id),
    guestName: text("guest_name"),
    guestNameNormalized: text("guest_name_normalized"),
    pegColor: text("peg_color"),
    joinedAt: instant("joined_at").notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.shootId, t.position),
    unique().on(t.shootId, t.userId),
    index().on(t.userId),
    check(
      "participant_identity",
      sql`(${t.userId} is null and nullif(trim(${t.guestName}), '') is not null)
    or (${t.userId} is not null and ${t.guestName} is null)`,
    ),
  ],
);

export const scores = pgTable(
  "scores",
  {
    id: id(),
    participantId: text("participant_id")
      .notNull()
      .references(() => participants.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    roundNumber: integer("round_number").notNull(),
    score: doublePrecision("score"),
    scoredAt: instant("scored_at"),
  },
  (t) => [
    unique().on(t.participantId, t.roundNumber),
    unique().on(t.participantId, t.position),
  ],
);

// Outside the runtime role's public schema. Preserve superseded Mongo records verbatim.
export const archive = pgSchema("mongo_archive");
const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
export const legacyDocuments = archive.table(
  "documents",
  {
    collection: text("collection").notNull(),
    id: text("id").notNull(),
    bson: bytea("bson").notNull(),
  },
  (t) => [primaryKey({ columns: [t.collection, t.id] })],
);

export const importState = archive.table("import_state", {
  id: text("id").primaryKey(),
  digest: text("digest").notNull(),
  legacyNumbering: boolean("legacy_numbering").notNull().default(false),
});

// Keep import reservations across source deletions and pre-cutover refreshes.
export const importedUserNumbers = archive.table("user_numbers", {
  userId: text("user_id").primaryKey(),
  userNumber: integer("user_number").notNull().unique(),
  backfilled: boolean("backfilled").notNull().default(false),
});
