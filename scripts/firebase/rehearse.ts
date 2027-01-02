// yarn test:firebase — requires Java 25+ and Chrome. No Next.js or Neon environment.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { initializeApp, deleteApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { chromium, type BrowserContext, type Page } from "playwright-core";
import { formats } from "../../src/lib/scoringFormats";
import { makeCard, documentBytes, fullyScored, type Card } from "./card";

assert.equal(process.env.GCLOUD_PROJECT, "demo-archery");
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:8080");
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:9099");
const app = initializeApp({ projectId: "demo-archery" });
const db = getFirestore(app);
const auth = getAuth(app);
const shoots = db.collection("shoots");
const profiles = db.collection("users");

async function finish(id: string, token: string, expected: Card["scores"]) {
  const { uid } = await auth.verifyIdToken(token);
  const ref = shoots.doc(id);
  await db.runTransaction(async tx => {
    const profile = await tx.get(profiles.doc(uid));
    const card = (await tx.get(ref)).data() as Card;
    assert(profile.exists && profile.get("deleted") !== true && card.createdBy === uid, "Only the owner can finish");
    assert.equal(card.completed, false);
    assert.deepEqual(card.scores, expected, "Unsaved scores");
    const now = new Date().toISOString();
    tx.update(ref, {
      completed: true,
      completedAt: now,
      updatedAt: now,
      __v: card.__v + 1,
      lastMutationId: null,
    });
  });
}

// Serve the actual service worker and give offlineShell the same asset layout as Next.
async function serve() {
  const bundle = await build({ entryPoints: ["scripts/firebase/panel.tsx"], bundle: true,
    minify: true, write: false, tsconfig: "tsconfig.json" });
  const hash = createHash("sha256").update(bundle.outputFiles[0].contents).digest("hex");
  const script = "/_next/static/" + hash + ".js";
  const worker = readFileSync("public/sw.js");
  const server = createServer((req, res) => {
    const path = req.url?.split("?")[0];
    if (path === script || path === "/sw.js") {
      res.setHeader("Content-Type", "text/javascript");
      if (path === script) res.setHeader("Cache-Control", "public, immutable");
      return res.end(path === script ? bundle.outputFiles[0].contents : worker);
    }
    res.setHeader("Content-Type", "text/html");
    res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
      <style>body{font:16px system-ui}button{min-height:44px;min-width:44px}button[aria-pressed=true]{background:lightblue}fieldset{min-width:0}fieldset div{display:grid;grid-template-columns:repeat(2,1fr)}svg{width:12px}</style>
      <div id="offline-score-shell"></div><script src="${script}"></script>`);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server;
}

declare global {
  interface Window {
    finishCard: typeof finish;
    demoToken(user: "owner" | "other"): Promise<string>;
    test: {
      token(): Promise<string>;
      scores(): Card["scores"];
      drafts(): Card["scores"];
      patch(id: string, fields: Record<string, unknown>): Promise<string>;
      read(): Promise<string>;
      switchUser(): Promise<void>;
    };
  }
}

async function checkRules(page: Page, source: Card) {
  // Use a separate card so intentionally malformed local writes never render in the panel.
  const card = { ...source, id: "a" + source.id.slice(1) };
  await shoots.doc(card.id).create(card);
  const [key, other] = card.participants[0].scoreIds;
  const row = { ...card.scores[key], score: 0, scoredAt: new Date().toISOString() };
  const change = { changedScoreId: key, ["scores." + key]: row };
  const denied = async (patch: Record<string, unknown>) => {
    const result = await page.evaluate(({ id, patch }) => window.test.patch(id, patch), { id: card.id, patch });
    assert.equal(result, "permission-denied");
  };
  await denied({ ...change, completed: true });
  await denied({ ...change, createdBy: "someone-else" });
  await denied({ ...change, ["scores." + other]: row });
  await denied({ changedScoreId: "extra", "scores.extra": row });
  const removed = { ...card.scores };
  delete removed[key];
  await denied({ changedScoreId: key, scores: removed });
  for (const invalid of [{ participantId: "other" }, { roundNumber: 2 }, { score: 999 },
    { arrows: [10, 8], score: 17 }]) {
    await denied({ ...change, ["scores." + key]: { ...row, ...invalid } });
  }
  assert.deepEqual((await shoots.doc(card.id).get()).data(), card);
  if (!card.scoringFormat.rules.stopOnFirstHit) {
    const edit = (arrows: number[], score: number) => ({
      ...change, ["scores." + key]: { ...row, arrows, score },
    });
    const ref = shoots.doc(card.id);
    await ref.update("scores." + key, { ...card.scores[key], arrows: [10, null] });
    await denied(edit([10, 8], 17));
    await denied(edit([10, 99], 109));
    await ref.update("scores." + key, { ...row, score: 18 });
    await denied({ ...change, ["scores." + key]: { ...card.scores[key], arrows: [10, null] } });
  }
}

async function run() {
  const ownerEmail = "owner@example.test";
  const otherEmail = "other@example.test";
  const { uid } = await auth.createUser({ email: ownerEmail, emailVerified: true, password: "demo-only" });
  const other = await auth.createUser({ email: otherEmail, emailVerified: true });
  const ownerProfile = profiles.doc(uid);
  await Promise.all([
    ownerProfile.create({ email: ownerEmail, name: "Owner", userNumber: 1 }),
    profiles.doc(other.uid).create({ email: otherEmail, name: "Other", userNumber: 2 }),
  ]);
  const server = await serve();
  const address = server.address();
  assert(address && typeof address !== "string");
  const profile = mkdtempSync(join(tmpdir(), "archery-demo-"));
  const errors: Error[] = [];
  let context: BrowserContext | undefined;
  async function launch(offline = false) {
    await context?.close();
    context = await chromium.launchPersistentContext(profile, {
      channel: "chrome", headless: true, offline, isMobile: true, hasTouch: true,
      viewport: { width: 390, height: 844 },
    });
    const page = context.pages()[0];
    await page.exposeFunction("finishCard", finish);
    await page.exposeFunction("demoToken", (user: string) =>
      auth.createCustomToken(user === "owner" ? uid : other.uid, { archeryEmailLink: true }));
    page.setDefaultTimeout(15000);
    page.on("pageerror", e => errors.push(e));
    return page;
  }
  const url = (card: Card) => "http://127.0.0.1:" + address.port + "/offline?shootId=" + card.id;
  const ready = async (page: Page) => {
    await page.locator("body[data-ready=yes]").waitFor();
    await page.getByText("Saved", { exact: true }).waitFor();
  };
  const open = async (card: Card) => {
    await shoots.doc(card.id).create(card);
    const page = await launch();
    await page.goto(url(card));
    await ready(page);
    return page;
  };
  const reopen = async (card: Card) => {
    const page = await launch(true);
    await page.goto("http://127.0.0.1:" + address.port + "/shoot/" + card.id + "/1");
    await page.getByText("Pending", { exact: true }).waitFor();
    return page;
  };
  try {
    const sizes = formats.map(f => documentBytes(fullyScored(makeCard("0".repeat(24), uid, f, 4))));
    console.log("Largest full four-person card across", sizes.length, "formats:", Math.max(...sizes), "bytes");
    const large = fullyScored(makeCard("b".repeat(24), uid, formats.find(f => f.id === "ifaa_standard")!, 32));
    for (const guest of large.participants.slice(1)) {
      guest.guestName = guest.guestNameNormalized = guest.id.padEnd(50, "é");
    }
    await shoots.doc(large.id).create(large);
    assert.deepEqual((await shoots.doc(large.id).get()).data(), large);
    console.log("32 archers, 28 stations, two arrows per station:", documentBytes(large), "bytes");
    assert.throws(() => makeCard("0".repeat(24), uid, formats[0], 500), /1 MiB/);
    for (const [index, format] of formats.entries()) {
      const card = {
        ...makeCard(String(index).padStart(24, "0"), uid, format),
        __v: 7,
        lastMutationId: "00000000-0000-4000-8000-000000000001",
      };
      if (format.id !== "wa_3d" && format.id !== "sifa_big_game") continue;
      const single = format.rules.stopOnFirstHit;
      let page = await open(card);
      await checkRules(page, card);
      await ready(page);
      const ref = shoots.doc(card.id);
      // Simulate a stale result at the server boundary, without timing a concurrent edit.
      await page.evaluate(() => {
        const submit = window.finishCard;
        window.finishCard = (id, token) => submit(id, token, {});
      });
      await page.getByText("Finish", { exact: true }).click();
      await page.getByText("Save failed").waitFor();
      assert.deepEqual((await ref.get()).data(), card);
      await page.reload();
      await ready(page);

      await page.context().setOffline(true);
      await page.getByLabel("Archer", { exact: true }).selectOption("1");
      await page.getByText("Next station").click();
      const first = single ? "20" : "10";
      await page.getByText(first, { exact: true }).first().click();
      await page.getByText("Pending").waitFor();
      const key = card.participants[1].scoreIds[1];
      assert.deepEqual((await ref.get()).get("scores"), card.scores);
      page = await reopen(card);
      await page.getByText(/Station 2$/).waitFor();
      assert.equal(await page.getByLabel("Archer", { exact: true }).inputValue(), "1");
      assert(await page.getByText("Finish", { exact: true }).isDisabled());
      assert.equal(await page.locator("[aria-pressed=true]").count(), 1);
      const clear = single ? "Clear score" : "Clear Arrow 1";
      await page.getByRole("button", { name: clear }).click();
      await page.locator("[aria-pressed=true]").waitFor({ state: "detached" });
      await page.getByText("0", { exact: true }).first().click();
      await page.locator("[aria-pressed=true]").first().waitFor();
      if (!single) {
        await page.getByText("8", { exact: true }).last().click();
        await page.getByText("= 8").waitFor();
      }
      const expected = await page.evaluate(() => window.test.scores());
      assert.equal(expected[key].score, single ? 0 : 8);
      if (!single) assert.deepEqual(expected[key].arrows, [0, 8]);
      await page.context().setOffline(false);
      await page.getByText("Saved", { exact: true }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.test.drafts()), {});
      await page.getByText("Finish", { exact: true }).click();
      await page.getByText("Finished", { exact: true }).waitFor();
      await page.reload();
      await ready(page);
      assert.deepEqual(await page.evaluate(() => window.test.scores()), expected);
      const finished = await ref.get();
      assert.equal(finished.get("completed"), true);
      assert.equal(finished.get("__v"), card.__v + 1);
      assert.equal(finished.get("lastMutationId"), null);
      assert.equal(finished.get("changedScoreId"), key);
      assert.equal(await page.evaluate(() => window.test.read()), "allowed");
      console.log(format.name, "passed offline restart, edits, rules and finish");
    }

    const card = makeCard("f".repeat(24), uid, formats.find(f => f.id === "wa_3d")!);
    let page = await open(card);
    await page.context().setOffline(true);
    await page.getByText("11", { exact: true }).last().click();
    await page.getByText("Pending").waitFor();
    const [key] = card.participants[0].scoreIds;
    const draft = { ...card.scores[key], arrows: [null, 11] };
    await page.context().close();
    await shoots.doc(card.id).update({ completed: true });
    page = await reopen(card);
    await page.context().setOffline(false);
    await page.getByText("Save failed").waitFor();
    await page.reload();
    await page.getByText("Save failed").waitFor();
    assert(await page.getByText("Finished", { exact: true }).isDisabled());
    assert.equal(await page.locator("[aria-pressed=true]").innerText(), "11");
    assert.deepEqual(await page.evaluate(() => window.test.drafts()), { [key]: draft });
    assert.deepEqual((await shoots.doc(card.id).get()).get("scores"), card.scores);
    const another = makeCard("e".repeat(24), uid, card.scoringFormat);
    page = await open(another);
    const patch = { changedScoreId: key, ["scores." + key]: draft };
    const write = (id: string) => page.evaluate(({ id, patch }) => window.test.patch(id, patch), { id, patch });
    assert.equal(await write(card.id), "permission-denied");
    assert.equal(await write(another.id), "allowed");
    patch["scores." + key] = { ...draft, arrows: [null, 8] };
    const ownerToken = await page.evaluate(() => window.test.token());
    // Use a fresh GET so the already open listener cannot supply its previous snapshot.
    const documentUrl = "http://127.0.0.1:8080/v1/projects/demo-archery/databases/(default)/documents/shoots/" + another.id;
    const readStatus = async (token = ownerToken) => {
      const response = await fetch(documentUrl, { headers: { Authorization: `Bearer ${token}` } });
      await response.body?.cancel();
      return response.status;
    };
    assert.equal(await readStatus(), 200);
    // Even the verified owner cannot access Firestore with a password or an unmarked custom token.
    for (const [action, fields] of [
      ["signInWithPassword", { email: ownerEmail, password: "demo-only" }],
      ["signInWithCustomToken", { token: await auth.createCustomToken(uid) }],
    ] as const) {
      const result = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:" + action + "?key=demo-only", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...fields, returnSecureToken: true }),
      });
      const { idToken } = await result.json();
      assert(idToken);
      assert.equal(await readStatus(idToken), 403);
    }
    await ownerProfile.delete();
    assert.equal(await readStatus(), 403);
    assert.equal(await write(another.id), "permission-denied");
    await ownerProfile.create({ deleted: true, deletedShoots: 0, anonymizedShoots: 0 });
    assert.equal(await readStatus(), 403);
    assert.equal(await write(another.id), "permission-denied");
    await assert.rejects(finish(another.id, ownerToken,
      (await shoots.doc(another.id).get()).get("scores")), /Only the owner can finish/);
    await page.evaluate(() => window.test.switchUser());
    await page.reload();
    await page.getByRole("alert").waitFor();
    assert.deepEqual(await page.evaluate(() => window.test.drafts()), {});
    assert.equal(await page.evaluate(() => window.test.read()), "permission-denied");
    assert.equal(await write(another.id), "permission-denied");
    assert.deepEqual((await shoots.doc(another.id).get()).get("scores")[key], draft);
    await assert.rejects(finish(another.id, await page.evaluate(() => window.test.token()),
      (await shoots.doc(another.id).get()).get("scores")), /Only the owner can finish/);
    await page.goto(url(card));
    await page.getByRole("alert").waitFor();
    assert.deepEqual(await page.evaluate(() => window.test.drafts()), {});
    assert.deepEqual(errors, []);
    console.log("Rejected offline edit retained for its owner only, with missing and deleted profiles denied");
  } finally {
    await context?.close();
    server.close();
    rmSync(profile, { recursive: true, force: true });
  }
}

run().finally(() => deleteApp(app));
