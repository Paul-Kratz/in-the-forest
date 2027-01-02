"use client";

import { signIn } from "next-auth/react";
import { useEffect, useRef } from "react";
import { firebaseEnabled } from "@/lib/runtimeConfig";
import { useRouter } from "next/navigation";
import { authErrorMessage, authPages, safeCallbackPath } from "@/lib/authPages";
import { LoginForm } from "./LoginForm";

export function LoginPage({
  callbackUrl,
  error,
}: {
  callbackUrl?: string;
  error?: string;
}) {
  const router = useRouter();
  const destination = () =>
    safeCallbackPath(callbackUrl, window.location.origin);

  const completing = useRef(false);
  useEffect(() => {
    if (!firebaseEnabled || completing.current || new URLSearchParams(location.search).get("mode") !== "signIn") return;
    completing.current = true;
    const path = safeCallbackPath(callbackUrl, location.origin);
    void import("@/lib/firebaseLogin").then(login => login.completeLink(path))
      .catch(() => location.replace("/login?error=Verification"));
  }, [callbackUrl]);

  const onGoogleLogin = async (turnstileToken: string) => {
    const fallbackError = "We couldn’t sign you in with Google. Please try again.";
    if (firebaseEnabled) {
      const { googleLogin } = await import("@/lib/firebaseLogin");
      return googleLogin(destination(), turnstileToken).catch(() => ({ error: fallbackError }));
    }
    const result = await signIn("google", {
      redirect: false,
      redirectTo: destination(),
      turnstileToken,
    });
    if (!result?.ok || result.error || !result.url) {
      return {
        error: authErrorMessage(result?.error) ?? fallbackError,
      };
    }
    const url = new URL(result.url, window.location.origin);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return { error: fallbackError };
    }
    router.push(url.href);
  };

  const onEmailLogin = async (email: string, turnstileToken: string) => {
    const callbackPath = destination();
    const result = firebaseEnabled
      ? await import("@/lib/firebaseLogin").then(login => login.sendLink(email, callbackPath, turnstileToken))
      : await signIn("resend", { email, redirect: false, redirectTo: callbackPath, turnstileToken });
    if (!result?.ok || result.error) {
      const fallbackError = "We couldn’t send your sign-in link. Please try again.";
      if (result?.error === "Turnstile") {
        return { error: authErrorMessage(result.error) ?? fallbackError };
      }
      if (result?.error === "AccessDenied") {
        return { error: "We couldn’t send your sign-in link. Wait a few minutes before trying again." };
      }
      return { error: fallbackError };
    }
    router.replace(
      `${authPages.verifyRequest}?${new URLSearchParams({ callbackUrl: callbackPath })}`,
    );
  };
  return (
    <LoginForm
      initialError={authErrorMessage(error)}
      onGoogle={onGoogleLogin}
      onEmail={onEmailLogin}
    />
  );
}
