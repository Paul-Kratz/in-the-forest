// Seed, rehearsal and import scripts must never target a real project.
if (process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID !== "demo-archery" ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099" ||
    process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080") {
  throw new Error("This script requires the local Firebase emulators.");
}
export { adminAuth, db } from "../../src/server/firebase/admin";
