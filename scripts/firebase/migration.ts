import { isDeepStrictEqual } from "node:util";
import { isProfileUid } from "../../src/server/firebase/profiles";
import { allowedPointsByArrow, documentBytes, hasRoomForScores, toShoot, type Card } from "../../src/server/firebase/card";
import { getParticipantStats } from "../../src/lib/scoreStats";
import { isValidObjectId } from "../../src/lib/isValidObjectId";
import type { IScoringFormat } from "../../src/models";
import type { restore } from "./restore";

export type Source = Awaited<ReturnType<typeof restore>>;
type Target = typeof import("../../src/server/firebase/admin");
type StoredCard = Card<IScoringFormat | null>;

// Keep diagnostics useful without printing any account or card contents.
export class MigrationError extends Error {}
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new MigrationError(message);
}

function unique<T>(values: T[], label: string) {
  const set = new Set(values);
  check(set.size === values.length, "Duplicate " + label);
  return set;
}

function prepare(source: Source) {
  const { users, accounts, shoots, formats } = source;
  const uids = unique(users.map(u => u.id), "user ID");
  unique(users.map(u => u.userNumber), "member number");
  unique(accounts.map(a => a.providerAccountId), "Google identity");
  unique(accounts.map(a => a.userId), "Google link for a user");
  unique(formats.map(f => f.id), "format ID");
  unique(shoots.map(s => s.id), "shoot ID");

  const google = new Map<string, string>();
  for (const { userId, provider, providerAccountId } of accounts) {
    check(provider === "google" && providerAccountId && uids.has(userId), "Invalid account link");
    google.set(userId, providerAccountId);
  }
  const identities = users.map(u => {
    check(isProfileUid(u.id) && u.id.length <= 128, "Invalid UID");
    const googleId = google.get(u.id);
    const email = u.email?.normalize("NFKC").trim().toLowerCase();
    check(email || googleId, "User has no sign-in method");
    return {
      uid: u.id, email, emailVerified: u.emailVerified !== null,
      displayName: u.name ?? undefined, photoURL: u.image ?? undefined,
      providerData: googleId ? [{ providerId: "google.com", uid: googleId }] : [],
    };
  });
  unique(identities.flatMap(u => u.email === undefined ? [] : [u.email]), "email");

  const scoreKeys = new Set<string>();
  const cards = shoots.map(row => {
    check(isValidObjectId(row.id) && row.id === row.id.toLowerCase(), "Invalid shoot ID");
    const { participants, version, createdAt, updatedAt, completedAt, ...fields } = row;
    const scores: StoredCard["scores"] = {};
    const memberIds = participants.flatMap(p => p.userId === null ? [] : [p.userId]);
    check(memberIds.every(id => uids.has(id)), "Unknown participant");
    // Shared shoots can outlive the account that created them.
    check(row.createdBy && (!uids.has(row.createdBy) || memberIds.includes(row.createdBy)), "Invalid creator");
    unique(memberIds, "member on a shoot");
    unique(participants.map(p => p.id), "participant ID");
    const card: StoredCard = {
      ...fields, __v: version, memberIds, scores, participantCount: participants.length,
      createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString(),
      completedAt: completedAt?.toISOString() ?? null,
      allowedPoints: row.scoringFormat ? allowedPointsByArrow(row.scoringFormat.rules) : {},
      participants: participants.map(({ userId, scores: rows, ...participant }) => {
        check(isValidObjectId(participant.id) && participant.id === participant.id.toLowerCase(), "Invalid participant ID");
        check(rows.length === row.totalStations && rows.every(r => Number.isInteger(r.roundNumber) &&
          r.roundNumber >= 1 && r.roundNumber <= row.totalStations), "Invalid station roster");
        unique(rows.map(r => r.roundNumber), "station");
        const scoreIds = rows.map(({ id, ...score }) => {
          check(isValidObjectId(id) && !scoreKeys.has(id), "Invalid or duplicate score ID");
          scoreKeys.add(id);
          scores[id] = { ...score, participantId: participant.id };
          return id;
        });
        return { ...participant, user: userId, scoreIds };
      }),
    };
    check(documentBytes(card) <= 1_048_576 &&
      (!card.scoringFormat || hasRoomForScores({ ...card, scoringFormat: card.scoringFormat })),
      "Card exceeds Firestore size limit");
    return card;
  });

  const nextNumber = users.reduce((n, u) => Math.max(n, u.userNumber + 1), source.nextNumber);
  check(Number.isSafeInteger(nextNumber) && nextNumber > 0, "Invalid next member number");
  const docs = new Map<string, object>();
  docs.set("counters/users", { nextNumber });
  for (const { id, emailVerified, createdAt, updatedAt, ...fields } of users) {
    docs.set("users/" + id, {
      ...fields, emailVerified: emailVerified?.toISOString() ?? null,
      createdAt: createdAt?.toISOString() ?? null, updatedAt: updatedAt?.toISOString() ?? null,
    });
  }
  for (const format of formats) {
    check(isProfileUid(format.id), "Invalid format ID");
    docs.set("scoringFormats/" + format.id, format);
  }
  for (const card of cards) docs.set("shoots/" + card.id, card);
  return { identities, docs };
}

export async function migrate({ adminAuth, db }: Target, source: Source, compareOnly = false) {
  const expected = prepare(source);
  if (!compareOnly) {
    check(!(await adminAuth.listUsers(1)).users.length && !(await db.listCollections()).length,
      "Import requires an empty destination");
    // Bulk Auth imports can replace existing accounts. Create each identity once.
    for (const { providerData, ...user } of expected.identities) {
      const created = await adminAuth.createUser(user);
      check(created.uid === user.uid, "Created UID mismatch");
      if (providerData.length) {
        await adminAuth.updateUser(created.uid, { providerToLink: providerData[0] });
      }
    }
  }

  const identities = new Map(expected.identities.map(u => [u.uid, u]));
  let token: string | undefined;
  do {
    const page = await adminAuth.listUsers(1000, token);
    for (const { uid, email, emailVerified, displayName, photoURL, providerData, disabled } of page.users) {
      // Firebase can include the email sign-in provider for a passwordless user.
      const emailLinks = providerData.filter(p => p.providerId === "password");
      check(!emailLinks.length || (emailLinks.length === 1 && email && emailLinks[0].uid === email),
        "Unexpected email provider");
      const links = providerData.filter(p => p.providerId !== "password").map(({ providerId, uid }) => ({ providerId, uid }));
      check(!disabled && isDeepStrictEqual(identities.get(uid), {
        uid, email, emailVerified, displayName, photoURL, providerData: links,
      }), "Auth user or provider mismatch");
      identities.delete(uid);
    }
    token = page.pageToken;
  } while (token);
  check(!identities.size, "Missing Auth users");

  if (!compareOnly) {
    const batch = db.batch();
    for (const [path, data] of expected.docs) batch.create(db.doc(path), data);
    await batch.commit();
  }

  const actual = new Map<string, object>();
  for (const collection of await db.listCollections()) {
    for (const doc of (await collection.get()).docs) actual.set(doc.ref.path, doc.data());
  }
  check(actual.size === expected.docs.size, "Firestore document count mismatch");
  for (const [path, data] of expected.docs) {
    check(isDeepStrictEqual(actual.get(path), data), path.split("/")[0] + " mismatch");
  }

  // Verify the app can reconstruct the original rows, including their order and totals.
  let slots = 0;
  let scored = 0;
  for (const row of source.shoots) {
    const shoot = toShoot(actual.get("shoots/" + row.id) as StoredCard);
    const roster = row.participants.map(({ userId, ...p }) => ({
      ...p, user: userId, ...getParticipantStats(p.scores),
    }));
    check(isDeepStrictEqual(shoot.participants, roster), "Reconstructed scorecard mismatch");
    slots += roster.reduce((n, p) => n + p.scores.length, 0);
    scored += shoot.scoredCount;
  }
  console.log("Verified", {
    users: source.users.length, googleLinks: source.accounts.length, formats: source.formats.length,
    shoots: source.shoots.length, completed: source.shoots.filter(s => s.completed).length, slots, scored,
  });
}
