import type { DecodedIdToken } from "firebase-admin/auth";
import { db } from "./admin";

export function isProfileUid(uid: string) {
  return Boolean(uid) && !uid.includes("/") && uid !== "." && uid !== ".." && !/^__.*__$/.test(uid);
}

export async function readProfile(uid: string) {
  const profile = (await db.collection("users").doc(uid).get()).data();
  if (!profile || profile.deleted === true) return null;

  return {
    id: uid,
    name: typeof profile.name === "string" ? profile.name : null,
    email: typeof profile.email === "string" ? profile.email : null,
    image: typeof profile.image === "string" ? profile.image : null,
    userNumber: typeof profile.userNumber === "number" ? profile.userNumber : null,
  };
}

export async function ensureProfile(identity: DecodedIdToken) {
  const userRef = db.collection("users").doc(identity.uid);
  const counterRef = db.collection("counters").doc("users");

  return db.runTransaction(async (transaction) => {
    const user = await transaction.get(userRef);
    if (user.exists) return user.get("deleted") !== true;

    const counter = await transaction.get(counterRef);
    const userNumber = counter.exists ? counter.get("nextNumber") : 1;
    if (!Number.isSafeInteger(userNumber) || userNumber < 1 || userNumber >= Number.MAX_SAFE_INTEGER) {
      throw new Error("Invalid Firebase user number counter");
    }

    const now = new Date().toISOString();
    transaction.create(userRef, {
      name: typeof identity.name === "string" ? identity.name : null,
      email: identity.email ?? null,
      image: typeof identity.picture === "string" ? identity.picture : null,
      userNumber,
      createdAt: now,
      updatedAt: now,
    });
    transaction.set(counterRef, { nextNumber: userNumber + 1 }, { merge: true });
    return true;
  });
}
