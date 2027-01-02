"use client";

import { useQuery } from "@tanstack/react-query";
import type { Session } from "next-auth";
import { signOut as nextSignOut, useSession as useNextSession } from "next-auth/react";
import { firebaseEnabled } from "./runtimeConfig";

function useFirebaseSession() {
  const { data, isPending, refetch } = useQuery<Session | null>({
    queryKey: ["firebase-session"],
    queryFn: async () => {
      const response = await fetch("/api/auth/session", { cache: "no-store" });
      if (!response.ok) throw new Error("Cannot verify session.");
      return response.json();
    },
    retry: false,
  });
  return { data, status: isPending ? "loading" : data ? "authenticated" : "unauthenticated", update: refetch };
}

export const useSession = firebaseEnabled ? useFirebaseSession : useNextSession;

export async function signOut(options: { redirectTo: string }) {
  if (!firebaseEnabled) return nextSignOut(options);
  const firebase = await import("./firebaseLogin");
  await firebase.logout();
  window.location.replace(options.redirectTo);
}
