import assert from "node:assert/strict";
import { initializeApp, deleteApp } from "firebase/app";
import { connectAuthEmulator, getAuth, GoogleAuthProvider, signInWithCredential, signInWithEmailLink } from "firebase/auth";
import { newId } from "../../src/lib/newId";
import { formats } from "../../src/lib/scoringFormats";
import { adminAuth, db } from "./emulator";
import { deleteUserAccount, getParticipatedShoots, getShootWithAccess, updateRound } from "../../src/server/firebase/data";
import { ensureProfile, readProfile } from "../../src/server/firebase/profiles";
import { migrate as runMigration, type Source } from "./migration";

const migrate = runMigration.bind(null, { adminAuth, db });

const now = new Date();
const users = ["GoogleArcher", "EmailArcher"].map((id, i) => ({
  id, email: id.toLowerCase() + "@example.test", name: id, userNumber: i + 10,
  image: null, emailVerified: i ? now : null, createdAt: now, updatedAt: null,
}));
const link = { userId: users[0].id, provider: "google", providerAccountId: "123456789" };
const participants = [...users.map(u => u.id), null].map(userId => ({
  id: newId(), userId, guestName: userId ? null : "Guest", guestNameNormalized: userId ? null : "guest",
  joinedAt: now.toISOString(), pegColor: "red",
  scores: [
    { id: newId(), roundNumber: 1, score: 0, scoredAt: null },
    { id: newId(), roundNumber: 2, score: null, arrows: [8, null], scoredAt: null },
    { id: newId(), roundNumber: 3, score: 18, arrows: [10, 8], scoredAt: now.toISOString() },
    { id: newId(), roundNumber: 4, score: null, scoredAt: null },
  ],
}));
const shoot = {
  id: newId(), version: 3, lastMutationId: "receipt", schemaVersion: 1,
  createdBy: users[0].id, participants, clubId: "carrowmore", totalStations: 4,
  createdAt: now, updatedAt: now, completedAt: null, completed: false, notes: "Original notes",
  scoringFormat: { ...formats.find(f => f.id === "wa_3d")!, name: "Historical format" },
};
const source: Source = {
  users, accounts: [link], formats, nextNumber: 24,
  shoots: [shoot, {
    ...shoot, id: newId(), createdBy: "Deleted", scoringFormat: null, completed: true, completedAt: now,
    participants: [{ ...participants[1], id: newId(), scores: participants[1].scores.map(s => ({ ...s, id: newId() })) }],
  }],
};

async function check() {
  const duplicate = { ...users[1], email: users[0].email.toUpperCase() };
  await assert.rejects(migrate({ ...source, users: [users[0], duplicate] }), /Duplicate email/);
  await assert.rejects(migrate({ ...source, accounts: [link, { ...link, userId: users[1].id }] }), /Duplicate Google/);
  const bad = structuredClone(source);
  bad.shoots[0].participants[1].scores[0].id = participants[0].scores[0].id;
  await assert.rejects(migrate(bad), /duplicate score ID/);
  await migrate(source);
  await assert.rejects(migrate(source), /empty destination/);
  await assert.rejects(adminAuth.createUser({ uid: users[0].id }), { code: "auth/uid-already-exists" });
  await migrate(source, true);
  const ref = db.doc("shoots/" + shoot.id);
  const field = "scores." + participants[0].scores[0].id + ".score";
  await ref.update(field, null);
  await assert.rejects(migrate(source, true), /shoots mismatch/);
  assert.equal((await ref.get()).get(field), null);
  await ref.update(field, 0);

  const app = initializeApp({ projectId: "demo-archery", apiKey: "demo-only" });
  try {
    const auth = getAuth(app);
    connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    const google = GoogleAuthProvider.credential(JSON.stringify({
      sub: link.providerAccountId, email: users[0].email, email_verified: true,
    }));
    const first = await signInWithCredential(auth, google);
    const email = users[1].email;
    const url = await adminAuth.generateSignInWithEmailLink(email, { url: "http://localhost:3100", handleCodeInApp: true });
    const second = await signInWithEmailLink(auth, email, url);
    for (const [i, { user }] of [first, second].entries()) {
      assert.equal(user.uid, users[i].id);
      await ensureProfile(await adminAuth.verifyIdToken(await user.getIdToken()));
      assert.equal((await readProfile(user.uid))?.userNumber, users[i].userNumber);
      const history = await getParticipatedShoots(user.uid);
      assert.equal(history.length, i + 1);
      const card = history.find(card => card.id === shoot.id)!;
      assert.deepEqual(card.participants[i].scores, participants[i].scores);
      assert.equal(card.participants[i].totalScore, 18);
      assert.equal(card.participants[0].scores.length, i ? 0 : 4);
    }
    const signup = "new@example.test";
    const signupLink = await adminAuth.generateSignInWithEmailLink(signup, { url: "http://localhost:3100", handleCodeInApp: true });
    const { user } = await signInWithEmailLink(auth, signup, signupLink);
    await ensureProfile(await adminAuth.verifyIdToken(await user.getIdToken()));
    assert.equal((await readProfile(user.uid))?.userNumber, source.nextNumber);
    assert.equal(await getShootWithAccess({ shootId: shoot.id, userId: user.uid }), "forbidden");
  } finally {
    await deleteApp(app);
  }
  const owner = { shootId: shoot.id, userId: shoot.createdBy };
  assert.deepEqual(await updateRound({
    ...owner, participantId: participants[2].id, roundNumber: 2, arrowNumber: 2,
    score: 10, mutationId: "new", expectedVersion: shoot.version, createdAt: Date.now(),
  }), { version: 4, mutationId: "new" });
  await deleteUserAccount(users[1].id);
  const saved = await getShootWithAccess(owner);
  assert(typeof saved === "object");
  assert.equal(saved.participants[1].user, null);
  assert.deepEqual(saved.participants[1].scores, participants[1].scores);
  assert.equal(saved.participants[2].scores[1].score, 18);
  console.log("Imported sign-in, numbering, history, privacy, guest scoring and account deletion passed");
}

check().finally(() => db.terminate());
