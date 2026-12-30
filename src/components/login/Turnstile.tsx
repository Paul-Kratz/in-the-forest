"use client";

import { Turnstile as Widget, type TurnstileInstance } from "@marsidev/react-turnstile";
import { useEffect, useState, type RefObject } from "react";
import { turnstileTestMode } from "@/lib/runtimeConfig";

export function Turnstile({ ref, onTokenChange }: {
  ref: RefObject<TurnstileInstance | null>;
  onTokenChange: (token: string | null) => void;
}) {
  const siteKey = turnstileTestMode
    ? "1x00000000000000000000AA"
    : process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? "";
  const [error, setError] = useState<"load" | "challenge" | null>(siteKey ? null : "load");

  // The shared script only reports load failures to the first widget that mounted.
  useEffect(() => {
    if (error || window.turnstile) return;
    const timer = setTimeout(() => {
      if (!window.turnstile) setError("load");
    }, 10_000);
    return () => clearTimeout(timer);
  }, [error]);

  function fail(reason: "load" | "challenge") {
    onTokenChange(null);
    setError(reason);
  }

  function retry() {
    if (error === "load") return window.location.reload();
    setError(null);
    ref.current?.reset();
  }

  return (
    <div className="mb-4">
      {error !== "load" && (
        <div className="max-[339px]:-mx-2.5">
          <Widget
            ref={ref}
            siteKey={siteKey}
            options={{ action: "login", size: "flexible", responseField: false }}
            scriptOptions={{ onError: () => fail("load") }}
            onSuccess={(token) => {
              setError(null);
              onTokenChange(token);
            }}
            onExpire={() => onTokenChange(null)}
            // Render failures have a message and no widget to reset. Challenge errors have a numeric code.
            onError={(code) => fail(/^\d+$/.test(code) ? "challenge" : "load")}
          />
        </div>
      )}
      {error && (
        <>
          <p role="alert" className="mt-2 text-sm text-red-800">
            {error === "load" ? "Security verification couldn’t load." : "Security verification failed."}
          </p>
          <button type="button" className="mt-2 text-sm underline" onClick={retry}>
            {error === "load" ? "Reload and try again" : "Retry verification"}
          </button>
        </>
      )}
    </div>
  );
}
