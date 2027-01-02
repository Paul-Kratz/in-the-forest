import type { IShoot } from "@/models";
import { ScoreQueueError } from "./scoreQueue";
import type { ScoreRequest } from "./syncNextScore";

export class RetryLater extends Error {}
export class AccessDenied extends ScoreQueueError {
  constructor() {
    super("Sign in as the shoot owner to access saved scores.");
  }
}

async function request(path: string, signal?: AbortSignal, init?: RequestInit) {
  const timeout = AbortSignal.timeout(15_000);
  const response = await fetch(path, {
    cache: "no-store",
    ...init,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  }).catch(() => { throw new RetryLater(); });

  if (response.status >= 500 || [408, 429].includes(response.status)) throw new RetryLater();
  if (response.redirected || [401, 403].includes(response.status)) throw new AccessDenied();
  if (response.status === 409) {
    throw new ScoreQueueError("The online shoot has changed.");
  }
  if (!response.ok && response.status !== 404) {
    throw new ScoreQueueError("Sync paused. Check your access and reopen this shoot.");
  }
  return response;
}

export async function fetchOwnedShoot(shootId: string, userId: string, signal?: AbortSignal) {
  const response = await request(`/api/shoot/${encodeURIComponent(shootId)}`, signal);
  if (response.status === 404) return null;
  if (response.headers.get("X-Score-Sync") !== "1") throw new AccessDenied();

  const shoot: IShoot = await response.json();
  if (shoot.id !== shootId || shoot.createdBy !== userId) throw new AccessDenied();
  if (!Number.isSafeInteger(shoot.__v) || shoot.__v < 0) {
    throw new ScoreQueueError("Couldn’t check the server scores. Try again.");
  }
  return shoot;
}

export async function sendScore(edit: ScoreRequest, signal: AbortSignal) {
  const response = await request("/api/roundScore", signal, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(edit),
  });
  if (response.status === 404) throw new AccessDenied();
  return response.json().catch((error) => {
    if (error instanceof SyntaxError) throw error;
    throw new RetryLater();
  });
}
