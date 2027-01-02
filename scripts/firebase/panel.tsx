// Mounted only by rehearse.ts on a temporary loopback origin.
import { createRoot } from "react-dom/client";
import { initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, signInWithCustomToken } from "firebase/auth";
import {
  connectFirestoreEmulator, doc, getDocFromServer, initializeFirestore,
  onSnapshot, persistentLocalCache, updateDoc,
} from "firebase/firestore";
import { ScorePanel } from "@/components/shoot/ScorePanel";
import { scoreStation } from "@/lib/scoreStats";
import { prepareOfflineShell } from "@/offline/offlineShell";
import { toShoot, type Card } from "./card";

const app = initializeApp({ projectId: "demo-archery", apiKey: "demo-only" });
const auth = getAuth(app);
connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
const db = initializeFirestore(app, { localCache: persistentLocalCache() });
connectFirestoreEmulator(db, "127.0.0.1", 8080);
const root = createRoot(document.getElementById("offline-score-shell")!);

async function open() {
  await auth.authStateReady();
  if (!auth.currentUser) {
    await signInWithCustomToken(auth, await window.demoToken("owner"));
  }
  const user = auth.currentUser!;
  const id = new URLSearchParams(location.search).get("shootId")!;
  const ref = doc(db, "shoots", id);
  const scope = user.uid + "/" + id;
  const draftKey = scope + "/draft";
  const drafts: Card["scores"] = JSON.parse(localStorage.getItem(draftKey) ?? "{}");
  let station = Number(localStorage.getItem(scope) ?? 0);
  let participant = Number(localStorage.getItem(scope + "/participant") ?? 0);
  let card: Card;
  let status = "Loading";

  // The runner uses the same unprivileged client to exercise denied requests.
  const test = {
    read: () => getDocFromServer(ref).then(() => "allowed", error => error.code),
    patch: (target: string, fields: Record<string, unknown>) =>
      updateDoc(doc(db, "shoots", target), fields).then(() => "allowed", error => error.code),
    token: () => user.getIdToken(),
    switchUser: async () => {
      unsubscribe();
      root.unmount();
      await signInWithCustomToken(auth, await window.demoToken("other"));
    },
    scores: () => card.scores,
    drafts: () => drafts,
  };
  Object.assign(window, { test });

  function render() {
    const shoot = toShoot(card);
    const archer = shoot.participants[participant];
    const row = archer.scores[station];
    const key = row.id!;
    const disabled = card.completed || status === "Save failed";
    function save(points: number | null, arrow?: number) {
      const current = drafts[key] ?? card.scores[key];
      const result = scoreStation(current, card.scoringFormat.rules, points, arrow);
      if (!result || (result.score === current.score &&
        JSON.stringify(result.arrows) === JSON.stringify(current.arrows))) return;
      const next = { ...current, ...result, scoredAt: result.score == null ? null : new Date().toISOString() };
      // Persist before sending. A rejected write disappears from Firestore's cache.
      try {
        localStorage.setItem(draftKey, JSON.stringify({ ...drafts, [key]: next }));
      } catch {
        return fail();
      }
      drafts[key] = next;
      status = "Pending";
      void updateDoc(ref, { ["scores." + key]: next, changedScoreId: key }).catch(fail);
    }

    root.render(<main>
      <h2>{shoot.scoringFormat?.name} · Station {row.roundNumber}</h2>
      <select aria-label="Archer" value={participant} onChange={event => {
        participant = Number(event.target.value);
        localStorage.setItem(scope + "/participant", event.target.value);
        render();
      }}>
        {shoot.participants.map((p, index) =>
          <option key={p.id} value={index}>{p.guestName ?? "Owner"}</option>)}
      </select>
      <output>{status}</output>
      <ScorePanel scoringFormat={card.scoringFormat} station={drafts[key] ?? row} disabled={disabled} onSetScore={save} />
      <button disabled={station + 1 >= archer.scores.length} onClick={() => {
        localStorage.setItem(scope, String(++station));
        render();
      }}>Next station</button>
      <button disabled={disabled || status !== "Saved" || !navigator.onLine || !!Object.keys(drafts).length}
        onClick={() => user.getIdToken().then(token => window.finishCard(id, token, card.scores)).catch(fail)}>
        {card.completed ? "Finished" : "Finish"}
      </button>
    </main>);
  }

  function fail() {
    status = "Save failed";
    if (card) render();
    else root.render(<p role="alert">{status}</p>);
  }

  const unsubscribe = onSnapshot(ref, { includeMetadataChanges: true }, snapshot => {
    const data = snapshot.data() as Card | undefined;
    if (!data || data.createdBy !== user.uid) return fail();
    card = data;
    if (!snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites) {
      for (const [key, draft] of Object.entries(drafts)) {
        const saved = data.scores[key];
        if (saved && saved.participantId === draft.participantId && saved.roundNumber === draft.roundNumber &&
            saved.score === draft.score && saved.scoredAt === draft.scoredAt &&
            JSON.stringify(saved.arrows) === JSON.stringify(draft.arrows)) delete drafts[key];
      }
      localStorage.setItem(draftKey, JSON.stringify(drafts));
      status = Object.keys(drafts).length ? "Save failed" : "Saved";
    } else {
      status = snapshot.metadata.hasPendingWrites ? "Pending" : "Cached";
    }
    render();
  }, fail);
}

void open();
if (navigator.onLine) void prepareOfflineShell().then(() => document.body.dataset.ready = "yes");
