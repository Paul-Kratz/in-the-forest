import { readFileSync } from "node:fs";
import { applicationDefault, cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { firebaseConfig, firebaseDemo, firebaseEnabled } from "../../lib/runtimeConfig";

const { projectId } = firebaseConfig;

function credentials() {
  if (!firebaseEnabled || !projectId) throw new Error("Firebase is not enabled.");
  if (firebaseDemo) {
    if (process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099" ||
        process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080") {
      throw new Error("Run the local Firebase emulators with yarn dev:firebase.");
    }
    return applicationDefault();
  }

  if (process.env.FIREBASE_AUTH_EMULATOR_HOST || process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_EMULATOR_HUB) {
    throw new Error("Cannot combine real Firebase with emulator hosts.");
  }
  const { FIREBASE_SERVICE_ACCOUNT, GOOGLE_APPLICATION_CREDENTIALS } = process.env;
  const json = FIREBASE_SERVICE_ACCOUNT || (GOOGLE_APPLICATION_CREDENTIALS && readFileSync(GOOGLE_APPLICATION_CREDENTIALS, "utf8"));
  if (!json) throw new Error("Missing Firebase Admin credentials.");
  let account;
  try {
    account = JSON.parse(json);
  } catch {
    throw new Error("Invalid Firebase Admin JSON.");
  }
  if (account?.project_id !== projectId) throw new Error("Firebase Admin project mismatch.");
  return cert(account);
}

const app = getApps().find(a => a.name === projectId) ?? initializeApp({ projectId, credential: credentials() }, projectId);
export const adminAuth = getAuth(app);
export const db = getFirestore(app);
