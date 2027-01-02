import { firebaseEnabled } from "@/lib/runtimeConfig";

// Select once per build. Never fall back to the other database if a request fails.
export const data = () => firebaseEnabled ? import("./firebase/data") : import("./postgres");
export const session = () => firebaseEnabled ? import("./firebase/session") : import("@/lib/auth");
export async function auth() {
  const provider = await session();
  return provider.auth();
}

export async function deletionUserId() {
  return firebaseEnabled ? (await import("./firebase/session")).deletionUserId() : (await auth())?.user?.id;
}
