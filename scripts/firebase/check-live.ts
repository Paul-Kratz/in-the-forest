import { loadEnvConfig } from "@next/env";

async function check() {
  loadEnvConfig(process.cwd());
  const { firebaseConfig, firebaseDemo } = await import("../../src/lib/runtimeConfig");
  if (firebaseDemo) throw new Error("Expected the real project");
  const { adminAuth, db } = await import("../../src/server/firebase/admin");
  try {
    const users = await adminAuth.listUsers(1);
    const collections = await db.listCollections();
    console.log(firebaseConfig.projectId, "Admin reads passed", {
      authEmpty: users.users.length === 0, firestoreEmpty: collections.length === 0,
    });
  } finally {
    await db.terminate();
  }
}

check().catch(() => {
  console.error("Firebase check failed. Check the project, Admin credentials and permissions.");
  process.exitCode = 1;
});
