const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
export const firebaseDemo = projectId === "demo-archery";
export const firebaseEnabled = firebaseDemo || process.env.NEXT_PUBLIC_USE_FIREBASE === "true";
export const firebaseConfig = firebaseDemo
  ? { projectId: "demo-archery", apiKey: "demo-only", authDomain: "demo-archery.firebaseapp.com" }
  : {
      projectId: projectId ?? "",
      apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY ?? "",
      authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ?? "",
      appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID ?? "",
    };

export const localFirebaseEmulators = firebaseDemo &&
  process.env.FIRESTORE_EMULATOR_HOST === "127.0.0.1:8080" &&
  process.env.FIREBASE_AUTH_EMULATOR_HOST === "127.0.0.1:9099" &&
  process.env.FIREBASE_EMULATOR_HUB === "127.0.0.1:4400";
export const firebaseCookieName = firebaseDemo ? "archery_firebase" : "archery_firebase_live";
export const ACTIVE_SHOOT_COOKIE = firebaseDemo ? "active_firebase_shoot"
  : firebaseEnabled ? "active_firebase_shoot_live" : "active_shoot";

export const turnstileTestMode = !firebaseEnabled &&
  process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_TURNSTILE_TEST === "1";
