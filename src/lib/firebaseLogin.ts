"use client";

import { initializeApp } from "firebase/app";
import {
  ActionCodeOperation, connectAuthEmulator, getAuth, GoogleAuthProvider, parseActionCodeURL,
  signInWithCustomToken, signInWithPopup, signOut, type UserCredential,
} from "firebase/auth";
import { firebaseConfig, firebaseDemo, firebaseEnabled } from "./runtimeConfig";
import { forgetOfflineShoot } from "@/offline/offlineAccess";

if (!firebaseEnabled) throw new Error("Firebase sign-in is unavailable.");

export const auth = getAuth(initializeApp(firebaseConfig));
if (firebaseDemo) {
  if (!["localhost", "127.0.0.1"].includes(location.hostname)) {
    throw new Error("Use yarn dev:firebase on localhost.");
  }
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
}
const emailKey = firebaseDemo ? "archery.demo.email" : `archery.${firebaseConfig.projectId}.email`;

async function post(path: string, body: object) {
  const response = await fetch("/api/auth/" + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "AccessDenied");
  return result;
}

async function startSession({ user }: UserCredential, destination: string, turnstileToken?: string) {
  try {
    await post("session", { idToken: await user.getIdToken(), turnstileToken });
  } catch (error) {
    await signOut(auth);
    throw error;
  }
  forgetOfflineShoot();
  localStorage.removeItem(emailKey);
  location.replace(destination);
}

export async function googleLogin(destination: string, token: string) {
  const result = await signInWithPopup(auth, new GoogleAuthProvider());
  if (!result.user.emailVerified) {
    await signOut(auth);
    return { error: "To verify your account, enter your Google email address below and request a sign-in link." };
  }
  await startSession(result, destination, token);
}

export async function sendLink(email: string, redirectTo: string, turnstileToken: string) {
  try {
    await post("signin/resend", { email, redirectTo, turnstileToken });
    localStorage.setItem(emailKey, email);
    return { ok: true, error: null };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Configuration" };
  }
}

export async function completeLink(destination: string) {
  const link = parseActionCodeURL(location.href);
  if (link?.operation !== ActionCodeOperation.EMAIL_SIGNIN) throw new Error("Verification");
  const email = localStorage.getItem(emailKey) ?? window.prompt("Confirm your email address to sign in");
  if (!email) throw new Error("Verification");
  const { customToken } = await post("email-link", { email, oobCode: link.code });
  if (typeof customToken !== "string" || !customToken) throw new Error("Verification");
  await startSession(await signInWithCustomToken(auth, customToken), destination);
}

export async function logout() {
  await post("signout", {});
  await signOut(auth);
}
