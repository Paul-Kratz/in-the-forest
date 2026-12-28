import { BSON, MongoClient, ObjectId, type Document } from "mongodb";
import * as schema from "../src/db/schema";

export class MigrationError extends Error {}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new MigrationError(message);
}

function id(value: unknown): string {
  check(value instanceof ObjectId, "Expected a Mongo ObjectId");
  return value.toHexString();
}

// Every source field must either map to a column or be checked against a
// derived value. Never silently discard data introduced after the rehearsal.
function fields(row: Document, allowed: string) {
  const keys = new Set(allowed.split(" "));
  check(Object.keys(row).every(key => keys.has(key)), "Unexpected Mongo document field");
}

type SourceUser = Omit<typeof schema.users.$inferSelect, "userNumber"> & { userNumber: number | null };

export function emptySnapshot() {
  return {
    users: [] as SourceUser[],
    accounts: [] as (typeof schema.accounts.$inferSelect)[],
    sessions: [] as (typeof schema.sessions.$inferSelect)[],
    verificationTokens: [] as (typeof schema.verificationTokens.$inferSelect)[],
    shoots: [] as (typeof schema.shoots.$inferSelect)[],
    participants: [] as (typeof schema.participants.$inferSelect)[],
    scores: [] as (typeof schema.scores.$inferSelect)[],
    legacyDocuments: [] as (typeof schema.legacyDocuments.$inferSelect)[],
  };
}
export type Snapshot = ReturnType<typeof emptySnapshot>;

export function mapUser(d: Document): Snapshot["users"][number] {
  fields(d, "_id name email emailVerified image userNumber createdAt updatedAt");
  return {
    id: id(d._id), name: d.name ?? null, email: d.email ?? null,
    emailVerified: d.emailVerified ?? null, image: d.image ?? null,
    userNumber: d.userNumber ?? null, createdAt: d.createdAt ?? null,
    updatedAt: d.updatedAt ?? null,
  };
}

export function appendShoot(result: Snapshot, shoot: Document) {
  fields(shoot, "_id __v schemaVersion createdBy clubId totalStations completed notes createdAt updatedAt completedAt firstScoredAt participantCount scoredCount totalScoreSlots participants");
  const shootId = id(shoot._id);
  result.shoots.push({
    id: shootId, version: shoot.__v, schemaVersion: shoot.schemaVersion, lastMutationId: null,
    createdBy: id(shoot.createdBy), clubId: shoot.clubId, totalStations: shoot.totalStations,
    completed: shoot.completed, notes: shoot.notes ?? null, createdAt: shoot.createdAt,
    updatedAt: shoot.updatedAt, completedAt: shoot.completedAt ?? null,
  });

  let count = 0;
  let first = Infinity;
  for (const [position, p] of shoot.participants.entries()) {
    fields(p, "_id user guestName guestNameNormalized pegColor joinedAt totalScore scoredCount scores");
    const participantId = id(p._id);
    result.participants.push({
      id: participantId, shootId, position, userId: p.user == null ? null : id(p.user),
      guestName: p.guestName ?? null, guestNameNormalized: p.guestNameNormalized ?? null,
      pegColor: p.pegColor ?? null, joinedAt: p.joinedAt,
    });
    let total = 0;
    let scored = 0;
    check(p.scores.length === shoot.totalStations, "Missing station");
    for (const [index, s] of p.scores.entries()) {
      fields(s, "_id roundNumber score scoredAt");
      check(s.roundNumber >= 1 && s.roundNumber <= shoot.totalStations, "Invalid station");
      result.scores.push({
        id: id(s._id), position: index, participantId, roundNumber: s.roundNumber,
        score: s.score, scoredAt: s.scoredAt ?? null,
      });
      if (s.score !== null) {
        check(Number.isFinite(s.score), "Invalid score");
        total += s.score;
        scored++;
      }
      if (s.scoredAt) first = Math.min(first, s.scoredAt.getTime());
    }
    check(total === p.totalScore && scored === p.scoredCount, "Participant totals disagree");
    count += scored;
  }
  check(shoot.participantCount === shoot.participants.length &&
    shoot.totalScoreSlots === shoot.participants.length * shoot.totalStations &&
    shoot.scoredCount === count &&
    (shoot.firstScoredAt?.getTime() ?? Infinity) === first, "Shoot aggregates disagree");
}

const legacy = ["shoots", "shootparticipants", "roundscores", "shoottypes"];
const collections = ["users", "accounts", "sessions", "verification_tokens", "shoots_denormalized", ...legacy];

export async function readSnapshot(uri: string) {
  const client = new MongoClient(uri, { readPreference: "primary" });
  const result = emptySnapshot();
  try {
    const db = client.db();
    const checkCollections = async () => {
      const current = await db.listCollections({}, { nameOnly: true }).toArray();
      check(current.length === collections.length && current.every(c => collections.includes(c.name)),
        "Mongo collection list changed. Check the source database and mappings.");
    };
    await checkCollections();
    const userIds = new Set<string>();
    // Mongo pins atClusterTime on the first read and reuses it across collections.
    await client.withSession({ snapshot: true }, async session => {
      for (const name of collections) {
        for await (const raw of db.collection(name).find({}, { session, raw: true })) {
          check(Buffer.isBuffer(raw), "Expected raw BSON");
          const d = BSON.deserialize(raw);
          const orphan = (name === "accounts" || name === "sessions") && !userIds.has(id(d.userId));
          if (orphan && name === "sessions") {
            check(d.expires instanceof Date && d.expires.getTime() <= Date.now(),
              "Unexpected unexpired session without a user");
          }
          if (legacy.includes(name) || orphan) {
            result.legacyDocuments.push({ collection: name, id: id(d._id), bson: raw });
          } else if (name === "shoots_denormalized") {
            appendShoot(result, d);
          } else if (name === "users") {
            const user = mapUser(d);
            userIds.add(user.id);
            result.users.push(user);
          } else if (name === "accounts") {
            fields(d, "_id userId type provider providerAccountId refresh_token access_token expires_at token_type scope id_token session_state");
            result.accounts.push({
              id: id(d._id), userId: id(d.userId), type: d.type, provider: d.provider,
              providerAccountId: d.providerAccountId, refresh_token: d.refresh_token ?? null,
              access_token: d.access_token ?? null, expires_at: d.expires_at ?? null,
              token_type: d.token_type ?? null, scope: d.scope ?? null, id_token: d.id_token ?? null,
              session_state: d.session_state ?? null,
            });
          } else if (name === "sessions") {
            fields(d, "_id userId sessionToken expires");
            result.sessions.push({
              id: id(d._id), userId: id(d.userId), sessionToken: d.sessionToken, expires: d.expires,
            });
          } else if (name === "verification_tokens") {
            fields(d, "_id identifier token expires");
            result.verificationTokens.push({
              id: id(d._id), identifier: d.identifier, token: d.token, expires: d.expires,
            });
          }
        }
      }
    });
    await checkCollections();
    check(result.users.length && result.shoots.length, "Refusing empty source");
    return result;
  } finally {
    await client.close();
  }
}
