// Run against yarn start:firebase. The real offline shell requires a built app.
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, type Page } from "playwright-core";
import { adminAuth, db } from "./emulator";
import { makeCard } from "./card";
import { newId } from "../../src/lib/newId";
import { formats } from "../../src/lib/scoringFormats";
import { documentBytes, hasRoomForScores, type Card } from "../../src/server/firebase/card";
import { scoreRows } from "../../src/offline/scoreRows";
import { applyScore } from "../../src/offline/applyScore";
import type { PendingScore } from "../../src/offline/storage";
import type { IShoot } from "../../src/models";

const origin = "http://localhost:3100";
const inbox = "http://127.0.0.1:9099/emulator/v1/projects/demo-archery/oobCodes";
const runId = Date.now();
const email = (role: string) => role + runId + "@example.test";

async function api(page: Page, path: string, method = "GET", data?: object, status = 200) {
  const result = await page.request.fetch(origin + "/api/" + path, {
    method, data, headers: { origin },
  });
  assert.equal(result.status(), status, method + " " + path + " returned " + result.status());
  return result.json();
}

async function returningGoogleLogin(page: Page, address: string) {
  await page.goto(origin + "/login?callbackUrl=/history");
  const popup = page.waitForEvent("popup");
  await page.getByText("Continue with Google").click();
  const google = await popup;
  assert.equal(new URL(google.url()).origin, new URL(inbox).origin);
  await google.getByText(address, { exact: true }).click();
}

async function emailLogin(page: Page, address: string) {
  await page.goto(origin + "/login?callbackUrl=/history");
  await page.getByLabel("Email address").fill(address);
  await page.getByRole("button", { name: "Email sign-in link" }).click();
  await page.waitForURL("**/login/check-email**");
  const { oobCodes } = await (await page.request.get(inbox)).json();
  const link = oobCodes.findLast((code: { email: string }) => code.email === address).oobLink;
  assert.equal(new URL(link).origin, new URL(inbox).origin);
  await page.goto(link);
  await page.waitForURL(origin + "/history");
  return (await api(page, "auth/session")).user;
}

// Seed the same v1 stores and untagged rows a pre-switch phone would carry.
async function queueOld(page: Page, card: IShoot, edits: PendingScore[]) {
  const shoot = edits.reduce(applyScore, card);
  await page.evaluate(({ shoot, edits }) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open("ArcheryDemo");
    open.onsuccess = () => {
      const tx = open.result.transaction(["shoots", "pendingScores"], "readwrite");
      tx.objectStore("shoots").put({
        id: shoot.id, shoot, userId: shoot.createdBy, syncVersion: 1, currentStation: 1, selectedParticipantId: null,
      });
      for (const edit of edits) tx.objectStore("pendingScores").add(edit);
      tx.oncomplete = () => { open.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  }), { shoot, edits });
}

async function waitPending(page: Page, shootId: string, count: number) {
  for (let i = 0; i < 150; i++) {
    const rows = await page.evaluate(id => new Promise<PendingScore[]>(resolve => {
      const open = indexedDB.open("ArcheryDemo");
      open.onsuccess = () => {
        const request = open.result.transaction("pendingScores").objectStore("pendingScores").index("shootId").getAll(id);
        request.onsuccess = () => { open.result.close(); resolve(request.result); };
      };
    }), shootId);
    if (rows.length === count) return rows;
    await delay(100);
  }
  throw new Error("Did not reach " + count + " queued scores");
}

async function check() {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const owner = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
    const member = await browser.newPage();
    const other = await browser.newPage();
    for (const page of [owner, member, other]) {
      page.setDefaultTimeout(15000);
      page.on("pageerror", e => console.error(e.message));
      page.on("response", r => {
        if (r.status() >= 400) console.warn(new URL(r.url()).pathname, r.status());
      });
    }
    const anon = await owner.request.get(origin + "/api/auth/session");
    assert.equal(anon.headers()["x-archery-emulator"], "demo-archery");
    assert.equal(await anon.json(), null);
    await api(owner, "shoot/participated", "GET", undefined, 401);
    const csrf = await owner.request.post(origin + "/api/auth/session", {
      headers: { origin: "http://localhost:3000" }, data: { idToken: "invalid" },
    });
    assert.equal(csrf.status(), 403);
    await api(owner, "auth/signin/resend", "POST", { email: email("test") }, 403);
    for (let attempt = 1; attempt <= 4; attempt++) {
      await api(owner, "auth/signin/resend", "POST", {
        email: email("limit"), turnstileToken: "demo-archery",
      }, attempt === 4 ? 429 : 200);
    }

    const uid = "ArcherABC" + runId;
    const profile = { email: email("owner"), name: "Original Archer", userNumber: 76543, image: null };
    await adminAuth.createUser({ uid, email: profile.email, emailVerified: false });
    const googleId = String(runId);
    await adminAuth.updateUser(uid, {
      providerToLink: { providerId: "google.com", uid: googleId, email: profile.email },
    });
    await db.collection("users").doc(uid).create(profile);
    await returningGoogleLogin(owner, profile.email);
    await owner.getByRole("alert").filter({ hasText: "request a sign-in link" }).waitFor();
    assert.equal(await api(owner, "auth/session"), null);
    const signedOut = await owner.context().storageState({ indexedDB: true });
    assert(!JSON.stringify(signedOut.origins).includes(uid));
    const original = await emailLogin(owner, profile.email);
    assert.deepEqual(original, { ...profile, id: uid });
    assert.equal((await adminAuth.getUserByProviderUid("google.com", googleId)).uid, uid);
    assert((await owner.context().cookies()).some(c => c.name === "archery_firebase" && c.httpOnly));
    const participant = await emailLogin(member, email("member"));
    await api(member, "user", "POST", { name: "Test Member" });
    console.log("Email link, cookie, CSRF check, returning mixed-case UID and member number passed");

    await other.goto(origin + "/login");
    const popup = other.waitForEvent("popup");
    await other.getByText("Continue with Google").click();
    const google = await popup;
    assert.equal(new URL(google.url()).origin, new URL(inbox).origin);
    await google.waitForLoadState("domcontentloaded");
    await google.getByText("Add new account").click();
    await google.locator("#email-input").fill(email("other"));
    await google.locator("#display-name-input").fill("Other Archer");
    await google.locator("#sign-in").click();
    await other.waitForURL(origin + "/");
    const third = (await api(other, "auth/session")).user;
    assert.equal(third.userNumber, participant.userNumber + 1);
    console.log("Google popup and sequential member numbers passed");

    const shoot: IShoot = await api(owner, "shoot", "POST", { clubId: "carrowmore", participants: [
      { userId: uid }, { userId: participant.id }, { guestName: "Guest" },
    ] }, 201);
    const path = "shoot/" + shoot.id;
    assert.match(shoot.id, /^[0-9a-f]{24}$/);
    assert.equal(shoot.scoringFormat?.id, "sifa_big_game");
    assert.equal(shoot.scoringFormat.rules.stopOnFirstHit, true);
    assert.equal(shoot.totalStations, 18);
    const returning = await browser.newPage();
    await returningGoogleLogin(returning, profile.email);
    await returning.waitForURL(origin + "/history");
    assert.deepEqual((await api(returning, "auth/session")).user, original);
    assert.equal((await api(returning, "shoot/participated"))[0].id, shoot.id);
    assert.equal((await db.doc("counters/users").get()).get("nextNumber"), third.userNumber + 1);
    await returning.close();
    console.log("Unverified Google account, email verification and returning Google history passed");
    const empty = (await db.collection("shoots").doc(shoot.id).get()).data() as Card;
    const notes = "x".repeat(1048576 - documentBytes(empty) - 100);
    assert(documentBytes({ ...empty, notes }) < 1048576 && !hasRoomForScores({ ...empty, notes }));
    await api(owner, "shoot", "PATCH", { shootId: shoot.id, expectedVersion: 0, notes }, 400);
    const score = (index: number, version: number, points: number) => ({
      shootId: shoot.id, participantId: shoot.participants[index].id,
      roundNumber: 1, score: points,
      createdAt: Date.now(), expectedVersion: version, mutationId: crypto.randomUUID(),
    });
    const first = score(0, 0, 20);
    await api(other, path, "GET", undefined, 403);
    await api(member, "roundScore", "PATCH", first, 404);
    const receipt = await api(owner, "roundScore", "PATCH", first);
    assert.deepEqual(await api(owner, "roundScore", "PATCH", first), receipt);
    await api(owner, "roundScore", "PATCH", score(0, 1, 16));
    await api(owner, "roundScore", "PATCH", score(2, 2, 0));
    await api(owner, "roundScore", "PATCH", score(2, 3, 14));
    const saved: IShoot = await api(owner, path);
    assert.equal(saved.participants[0].scores[0].score, 16);
    assert.equal(saved.participants[2].scores[0].score, 14);
    assert.equal(saved.participants[0].totalScore, 16);
    assert.equal(saved.__v, 4);
    const view = await api(member, path);
    assert.deepEqual(view.participants[0].scores, []);
    assert.deepEqual(view.participants[2].scores, []);
    assert.equal(view.participants[1].scores.length, 18);
    assert(!("scores" in view));
    assert.deepEqual(await api(member, "shoot/participated"), [view]);
    assert.deepEqual(await api(other, "shoot/participated"), []);
    const change = { shootId: shoot.id, expectedVersion: 4, completed: true, notes: "Saved notes", expectedScores: scoreRows(saved) };
    await api(member, "shoot", "PATCH", change, 404);
    await api(owner, "shoot", "PATCH", { ...change, expectedScores: {} }, 409);
    await api(owner, "shoot", "PATCH", change);
    await api(owner, "roundScore", "PATCH", score(0, 5, 5), 409);
    assert.equal((await api(owner, path)).notes, "Saved notes");
    await owner.goto(origin + "/");
    await owner.getByRole("button", { name: "Add Test Member" }).waitFor();
    await owner.goto(origin + "/trends");
    await owner.getByRole("button", { name: "Open menu" }).waitFor();

    const solo = await api(owner, "shoot", "POST", { clubId: "marbleArchers", participants: [] }, 201);
    await api(owner, "roundScore", "PATCH", {
      ...first, shootId: solo.id, participantId: solo.participants[0].id, score: 999, arrowNumber: undefined,
    }, 400);
    assert.equal((await api(owner, "shoot/" + solo.id)).__v, 0);
    const soloUrl = origin + "/shoot/" + solo.id + "/1";
    const old = {
      shootId: solo.id, userId: uid, participantId: solo.participants[0].id, score: 20,
      roundNumber: 1, createdAt: Date.now(), expectedVersion: 0, mutationId: crypto.randomUUID(),
    };
    // First request reached the server, but the phone never received the reply.
    const accepted = await api(owner, "roundScore", "PATCH", old);
    const correction = { ...old, score: 0, expectedVersion: undefined, mutationId: crypto.randomUUID() };
    await queueOld(owner, { ...solo, scoringFormat: undefined }, [old, correction]);
    await owner.route("**/api/roundScore", route => route.abort());
    await owner.goto(soloUrl);
    const twenty = owner.getByRole("region", { name: "Score for archer" }).getByRole("button", { name: /20/ }).first();
    await twenty.waitFor();
    assert(await twenty.isDisabled());
    owner.once("dialog", dialog => dialog.accept());
    await owner.getByRole("button", { name: "Open menu" }).click();
    await owner.getByText("Log out").click();
    await owner.waitForURL(origin + "/login");
    assert.equal(await api(owner, "auth/session"), null);
    const state = await owner.context().storageState({ indexedDB: true });
    // Playwright's saved state includes IndexedDB when requested, but its types omit it.
    type Origin = { indexedDB: { name: string; stores: { name: string; records: unknown[] }[] }[] };
    const { indexedDB: databases } = state.origins.find(o => o.origin === origin) as unknown as Origin;
    const records = (db: string, store: string) => databases.find(d => d.name === db)!.stores.find(s => s.name === store)!.records;
    assert.equal(records("ArcheryDemo", "pendingScores").length, 2);
    assert(!JSON.stringify(records("firebaseLocalStorageDb", "firebaseLocalStorage")).includes(uid));
    assert.deepEqual(await emailLogin(owner, profile.email), original);
    await owner.goto(soloUrl);
    await owner.getByText("Waiting for earlier scores to sync.").waitFor();
    assert(await twenty.isDisabled());
    await owner.unroute("**/api/roundScore");
    const sent: string[] = [];
    owner.on("request", r => {
      if (r.url().endsWith("/api/roundScore")) sent.push(r.postDataJSON().mutationId);
    });
    await owner.evaluate(() => window.dispatchEvent(new Event("online")));
    await waitPending(owner, solo.id, 0);
    assert.deepEqual(sent, [old.mutationId, correction.mutationId]);
    const replayed = await api(owner, "shoot/" + solo.id);
    assert.equal(replayed.participants[0].scores[0].score, 0);
    assert.equal(replayed.__v, accepted.version + 1);

    // Offline native edit survives closing the document and does not go through PATCH.
    await owner.locator('section[aria-label="Score for archer"] button:enabled').first().waitFor();
    await owner.waitForFunction(id => JSON.parse(localStorage.getItem("archery.demo.offline") ?? "null")?.shootId === id, solo.id);
    await owner.context().setOffline(true);
    await twenty.click();
    await waitPending(owner, solo.id, 1);
    await owner.goto("about:blank");
    await owner.goto(soloUrl);
    await owner.waitForURL("**/offline?shootId=" + solo.id);
    await owner.getByRole("button", { name: "20 Kill", pressed: true }).waitFor();
    await waitPending(owner, solo.id, 1);
    await owner.context().setOffline(false);
    await waitPending(owner, solo.id, 0);
    const native = await api(owner, "shoot/" + solo.id);
    assert.equal(native.participants[0].scores[0].score, 20);
    assert.equal(native.__v, replayed.__v);
    assert.equal(sent.length, 2);
    const retry = { ...correction, expectedVersion: 1 };
    assert.deepEqual(await api(owner, "roundScore", "PATCH", retry), { mutationId: correction.mutationId, version: 2 });
    await api(owner, "roundScore", "PATCH", { ...old, expectedVersion: 2 }, 409);
    const finish = { shootId: solo.id, expectedVersion: 2, completed: true, expectedScores: scoreRows(native) };
    await api(owner, "shoot", "PATCH", { ...finish, expectedScores: scoreRows(replayed) }, 409);
    await api(owner, "shoot?shootId=" + solo.id + "&expectedVersion=2", "DELETE", { expectedScores: scoreRows(replayed) }, 409);
    await api(owner, "shoot", "PATCH", finish);
    await api(owner, "shoot", "PATCH", { shootId: solo.id, expectedVersion: 3, completed: false });
    await api(owner, "roundScore", "PATCH", retry, 409);
    await api(owner, "roundScore", "PATCH", { ...old, expectedVersion: 4 }, 409);
    await queueOld(owner, { ...replayed, __v: 1 }, [retry]);
    const conflict = owner.waitForResponse(r => r.url().endsWith("/api/roundScore") && r.status() === 409);
    await owner.reload();
    await conflict;
    await waitPending(owner, solo.id, 1);
    assert.equal((await api(owner, "shoot/" + solo.id)).participants[0].scores[0].score, 20);

    // Historical cards keep their saved format when the club default changes.
    const arrows = makeCard(newId(), uid, formats.find(f => f.id === "wa_3d")!, 1);
    arrows.clubId = "carrowmore";
    await db.doc("shoots/" + arrows.id).create(arrows);
    await owner.goto(origin + "/shoot/" + arrows.id + "/1");
    const ten = owner.getByRole("button", { name: "10", exact: true }).first();
    await ten.waitFor();
    await owner.context().setOffline(true);
    await ten.click();
    await owner.getByRole("button", { name: "8", exact: true }).last().click();
    await waitPending(owner, arrows.id, 2);
    await owner.context().setOffline(false);
    await waitPending(owner, arrows.id, 0);
    const two = await api(owner, "shoot/" + arrows.id);
    assert.equal(two.totalStations, 24);
    assert.deepEqual(two.participants[0].scores[0].arrows, [10, 8]);
    assert.equal(two.participants[0].totalScore, 18);
    await waitPending(owner, solo.id, 1);
    console.log("Legacy receipt, ordered replay, offline restart, finish/reopen and independent arrow scoring passed");

    // A previous native transaction committed just before losing its reply.
    const ref = db.doc("shoots/" + arrows.id);
    const scoreId = two.participants[0].scores[0].id;
    await owner.waitForFunction(id => JSON.parse(localStorage.getItem("archery.demo.offline") ?? "null")?.shootId === id, arrows.id);
    await owner.context().setOffline(true);
    await owner.getByRole("button", { name: "11", exact: true }).first().click();
    const [lost] = await waitPending(owner, arrows.id, 1);
    const committed = await ref.update({ ["scores." + scoreId]: lost.firestore!.after });
    await owner.context().setOffline(false);
    await waitPending(owner, arrows.id, 0);
    assert((await ref.get()).updateTime!.isEqual(committed.writeTime));

    // A different server edit must leave both the saved row and this phone's draft intact.
    await owner.context().setOffline(true);
    await ten.click();
    const [draft] = await waitPending(owner, arrows.id, 1);
    assert.equal(draft.userId, uid);
    assert.equal(draft.participantId, two.participants[0].id);
    assert.equal(draft.roundNumber, 1);
    assert.equal(draft.arrowNumber, 1);
    assert.equal(draft.score, 10);
    const remote = { ...lost.firestore!.after, arrows: [5, 8], score: 13 };
    await ref.update({ ["scores." + scoreId]: remote });
    await owner.goto("about:blank");
    await owner.goto(origin + "/shoot/" + arrows.id + "/1");
    await owner.getByText("= 18", { exact: true }).waitFor();
    await owner.context().setOffline(false);
    await owner.getByText("The online score has changed.").waitFor();
    assert.deepEqual(await waitPending(owner, arrows.id, 1), [draft]);
    assert.deepEqual((await ref.get()).get("scores." + scoreId), remote);
    console.log("Native retry and rejected offline draft retained across restart passed");
    assert.deepEqual((await api(owner, path)).participants, saved.participants);
    console.log("Owner, participant and outsider access, history, scoring, guest, finish and sign-out passed");

    await api(member, "user", "DELETE", { userId: participant.id });
    assert.equal(await api(member, "auth/session"), null);
    const after = await api(owner, path);
    assert.equal(after.participants[1].user, null);
    assert.equal(after.participants[1].guestName, "Test Member");
    assert.deepEqual(after.participants[0].scores, saved.participants[0].scores);
    assert.deepEqual(after.participants[2].scores, saved.participants[2].scores);
    // Simulate interruption after the Firestore transaction but before Auth deletion.
    const counts = { deletedShoots: 0, anonymizedShoots: 1 };
    await db.collection("users").doc(third.id).set({ deleted: true, ...counts });
    assert.equal(await api(other, "auth/session"), null);
    await api(other, "user", "DELETE", { userId: uid }, 409);
    assert.deepEqual(await api(other, "user", "DELETE", { userId: third.id }), counts);
    await assert.rejects(adminAuth.getUser(third.id), { code: "auth/user-not-found" });
    assert.deepEqual(await api(owner, path), after);
    await api(owner, "shoot?shootId=" + shoot.id + "&expectedVersion=" + after.__v, "DELETE");
    await api(owner, path, "GET", undefined, 404);
    // Firebase compares whole seconds and only revokes sessions strictly older than the cutoff.
    await delay(1000);
    await adminAuth.revokeRefreshTokens(uid);
    assert.equal(await api(owner, "auth/session"), null);
    await api(owner, "user", "DELETE", { userId: uid }, 401);
    assert.equal((await adminAuth.getUser(uid)).uid, uid);
    console.log("Account removal, shared scores, shoot deletion and session revocation passed");
  } finally {
    await browser.close();
    await db.terminate();
  }
}

void check();
