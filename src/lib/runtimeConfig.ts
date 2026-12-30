export const ACTIVE_SHOOT_COOKIE = "active_shoot";

export const turnstileTestMode =
  process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_TURNSTILE_TEST === "1";
