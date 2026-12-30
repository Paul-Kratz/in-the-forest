"use client";

import { signIn } from "next-auth/react";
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

  const onGoogleLogin = async (turnstileToken: string) => {
    const fallbackError = "We couldn’t sign you in with Google. Please try again.";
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
    const result = await signIn("resend", {
      email,
      redirect: false,
      redirectTo: callbackPath,
      turnstileToken,
    });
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
