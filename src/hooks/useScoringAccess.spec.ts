import { act, renderHook, waitFor } from "@testing-library/react";
import { prepareOfflineShell } from "@/functions/offlineShell";
import { forgetOfflineShoot, offlineGrant, offlineRevision } from "@/functions/offlineAccess";
import { useOfflineBackup, useScoringAccess } from "./useScoringAccess";

jest.mock("@/functions/offlineShell", () => ({ prepareOfflineShell: jest.fn() }));
jest.mock("@/functions/localDb", () => ({
  getLocalShoot: async () => ({ syncVersion: 1, shoot: { createdBy: "owner" } }),
  checkOtherShoots: jest.fn(),
}));

const mockSession = jest.fn();
jest.mock("next-auth/react", () => ({ useSession: () => mockSession() }));

const originalFetch = global.fetch;
const owner = { data: { user: { id: "owner" } }, status: "authenticated" };

beforeAll(() => {
  Object.defineProperty(navigator, "locks", {
    configurable: true, value: { request: async (_key: string, run: () => Promise<void>) => run() },
  });
});

afterEach(() => {
  global.fetch = originalFetch;
  jest.useRealTimers();
});

it("retains the open card on an offline refresh and locks on a confirmed sign-out", async () => {
  global.fetch = jest.fn()
    .mockRejectedValueOnce(new Error("No connection"))
    .mockResolvedValueOnce(new Response("null"));
  mockSession.mockReturnValue(owner);
  const { result, rerender } = renderHook(() => useScoringAccess("owner"));
  mockSession.mockReturnValue({ data: null, status: "unauthenticated" });
  await act(async () => rerender());
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(result.current).toBe(true);
  act(() => { window.dispatchEvent(new Event("online")); });
  await waitFor(() => expect(result.current).toBe(false));
});

it("hides an owner’s card when the active account changes", () => {
  mockSession.mockReturnValue(owner);
  const { result, rerender } = renderHook(() => useScoringAccess("owner"));
  mockSession.mockReturnValue({ data: { user: { id: "participant" } }, status: "authenticated" });
  rerender();
  expect(result.current).toBe(false);
});

it("locks at the known session expiry", () => {
  jest.useFakeTimers();
  mockSession.mockReturnValue(owner);
  const expires = new Date(Date.now() + 1000).toISOString();
  const { result } = renderHook(() => useScoringAccess("owner", expires));
  expect(result.current).toBe(true);
  act(() => { jest.advanceTimersByTime(1000); });
  expect(result.current).toBe(false);
});

it.each([false, true])("waits for automatic preparation and honours sign-out during it (%s)", async signOut => {
  localStorage.clear();
  mockSession.mockReturnValue(owner);
  let finish!: () => void;
  jest.mocked(prepareOfflineShell).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const revision = offlineRevision("shoot");
  const { result, rerender } = renderHook(() => useOfflineBackup("shoot", "owner", "2099-01-01", revision));
  expect(result.current).toBe(false);
  if (signOut) {
    mockSession.mockReturnValue({ data: null, status: "unauthenticated" });
    rerender();
  }
  await act(async () => finish());
  expect(result.current).toBe(!signOut);
  expect(Boolean(offlineGrant())).toBe(!signOut);
});

it("retries preparation on reconnect and notices revocation by another tab", async () => {
  localStorage.clear();
  mockSession.mockReturnValue(owner);
  jest.mocked(prepareOfflineShell).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce();
  const revision = offlineRevision("shoot");
  const { result } = renderHook(() => useOfflineBackup("shoot", "owner", "2099-01-01", revision));
  await act(async () => {});
  expect(result.current).toBe(false);
  await act(async () => { window.dispatchEvent(new Event("online")); });
  expect(result.current).toBe(true);
  act(() => {
    forgetOfflineShoot("shoot");
    window.dispatchEvent(new Event("storage"));
  });
  expect(result.current).toBe(false);
});
