import type { NextConfig } from "next";
import { firebaseConfig, firebaseDemo, firebaseEnabled, localFirebaseEmulators } from "./src/lib/runtimeConfig";

if (firebaseDemo && !localFirebaseEmulators) {
  throw new Error("This Firebase rehearsal requires yarn dev:firebase and local emulators.");
}
if (firebaseEnabled && !firebaseDemo) {
  if (process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST || process.env.FIREBASE_EMULATOR_HUB) {
    throw new Error("Cannot combine real Firebase with emulator hosts.");
  }
  if (Object.values(firebaseConfig).some(value => !value) ||
      !(process.env.FIREBASE_SERVICE_ACCOUNT || process.env.GOOGLE_APPLICATION_CREDENTIALS) ||
      !process.env.FIREBASE_APP_ORIGIN) {
    throw new Error("Missing Firebase web configuration, Admin credentials or app origin.");
  }
}

const nextConfig: NextConfig = {
  ...(firebaseEnabled && process.env.VERCEL !== "1" && {
    distDir: firebaseDemo ? ".next-firebase" : ".next-firebase-live",
  }),
  // Keep the development launcher from covering mobile navigation controls.
  devIndicators: false,
  outputFileTracingIncludes: {
    "/api/auth/**": ["./public/icons/icon-192.png"],
  },
  turbopack: {
    root: process.cwd(),
  },
  images: {
    remotePatterns: [new URL("https://cdn.mos.cms.futurecdn.net/**")],
  },
};

export default nextConfig;
