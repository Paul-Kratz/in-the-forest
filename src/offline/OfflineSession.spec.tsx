import "fake-indexeddb/auto";
import { deserialize, serialize } from "node:v8";
import { BroadcastChannel } from "node:worker_threads";
import { act, render, waitFor } from "@testing-library/react";
import { createTestShootData } from "@/testFixtures/shoot";
import { OfflineSession } from "./OfflineSession";
import { offlineRevision, rememberShoot, restoreOfflineShoot } from "./offlineAccess";
import { saveLocalScore, saveLocalShoot } from "./scoreQueue";
import { localDb } from "./storage";

let mockPath = "/";
let mockUser = "owner";
let mockLoading = false;
const mockUpdate = jest.fn();
jest.mock("next/navigation", () => ({ usePathname: () => mockPath }));
jest.mock("next-auth/react", () => ({
  useSession: () => ({
    data: mockUser ? { user: { id: mockUser }, expires: "2099-01-01" } : null,
    status: mockLoading ? "loading" : mockUser ? "authenticated" : "unauthenticated",
    update: mockUpdate,
  }),
}));

const originalFetch = global.fetch;
const fetchMock = jest.fn();

beforeEach(async () => {
  global.structuredClone ??= (value) => deserialize(serialize(value));
  Object.assign(global, { BroadcastChannel });
  global.fetch = fetchMock.mockReset();
  mockUpdate.mockReset();
  mockLoading = false;
  localStorage.clear();
  mockPath = "/";
  mockUser = "owner";
  await localDb.pendingScores.clear();
  await localDb.shoots.clear();
});

afterAll(async () => {
  global.fetch = originalFetch;
  await localDb.delete();
});

async function score(shootId: string, userId = mockUser) {
  const shoot = createTestShootData({ id: shootId, createdBy: userId });
  await saveLocalShoot({ id: shootId, userId, shoot, syncVersion: 1, currentStation: 1, selectedParticipantId: null });
  await saveLocalScore({ shootId, userId, participantId: shoot.participants[0].id, roundNumber: 1, score: 0 });
}

it("syncs a new shoot after reconnecting even when an older shoot is stuck", async () => {
  await score("old");
  await score("private", "other-owner");
  const saved = await localDb.pendingScores.toArray();
  let connected = false;
  const sent: string[] = [];
  fetchMock.mockImplementation(async (url, init) => {
    if (url.startsWith("/api/shoot/")) {
      const id = url.split("/").pop();
      const shoot = createTestShootData({ id, createdBy: mockUser });
      return Response.json(shoot, { headers: { "X-Score-Sync": "1" } });
    }
    const { shootId, mutationId, expectedVersion } = JSON.parse(init.body);
    sent.push(shootId);
    if (shootId === "old") return new Response("{}", { status: 409 });
    if (!connected) throw new Error("Offline");
    return Response.json({ mutationId, version: expectedVersion + 1 });
  });
  const page = render(<OfflineSession />);
  await waitFor(() => expect(sent).toEqual(["old"]));

  mockPath = "/shoot/new/1";
  page.rerender(<OfflineSession />);
  await act(async () => score("new"));
  const grant = { shootId: "new", userId: mockUser, expires: "2099-01-01" };
  await rememberShoot(grant, offlineRevision("new"), new AbortController().signal);
  const local = await restoreOfflineShoot("new", mockUser);
  expect(local?.shoot.participants[0].scores[0].score).toBe(0);
  expect(sent).toEqual(["old"]);

  mockPath = "/";
  page.rerender(<OfflineSession />);
  await waitFor(() => expect(sent).toEqual(["old", "new"]));
  connected = true;
  act(() => { window.dispatchEvent(new Event("online")); });
  await waitFor(async () => expect(await localDb.pendingScores.toArray()).toEqual(saved));
  expect(sent).toEqual(["old", "new", "new"]);
  expect(fetchMock).not.toHaveBeenCalledWith("/api/shoot/private", expect.anything());
});

it("leaves the offline card to the scorer and stops background sync on account switch", async () => {
  await score("active");
  await score("other");
  const saved = await localDb.pendingScores.toArray();
  await score("incoming", "other-owner");
  const grant = { shootId: "active", userId: mockUser, expires: "2099-01-01" };
  await rememberShoot(grant, offlineRevision("active"), new AbortController().signal);
  mockPath = "/offline";
  fetchMock.mockReturnValueOnce(new Promise(() => {})).mockImplementationOnce(async () =>
    Response.json(createTestShootData({ id: "incoming", createdBy: mockUser }), { headers: { "X-Score-Sync": "1" } })
  ).mockImplementationOnce(async (_, init) => Response.json({
    mutationId: JSON.parse(init.body).mutationId, version: 1,
  }));
  const page = render(<OfflineSession />);
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  const [[url, request]] = fetchMock.mock.calls;
  expect(url).toBe("/api/shoot/other");
  mockUser = "other-owner";
  page.rerender(<OfflineSession />);
  expect(request.signal.aborted).toBe(true);
  await waitFor(async () => expect(await localDb.pendingScores.toArray()).toEqual(saved));
});

it("refreshes once if the session check fails just after reconnecting", () => {
  const page = render(<OfflineSession />);
  act(() => { window.dispatchEvent(new Event("online")); });
  mockUser = "";
  page.rerender(<OfflineSession />);
  mockLoading = true;
  page.rerender(<OfflineSession />);
  mockLoading = false;
  page.rerender(<OfflineSession />);
  expect(mockUpdate).toHaveBeenCalledTimes(1);
});

it.each([false, true])("refreshes a missing session on reconnect (loading=%s)", async loading => {
  await score("old");
  mockUser = "";
  mockLoading = loading;
  const page = render(<OfflineSession />);
  act(() => { window.dispatchEvent(new Event("online")); });
  if (loading) {
    expect(mockUpdate).not.toHaveBeenCalled();
    mockLoading = false;
    page.rerender(<OfflineSession />);
  }
  expect(mockUpdate).toHaveBeenCalledTimes(1);
  expect(fetchMock).not.toHaveBeenCalled();
  mockUser = "owner";
  fetchMock.mockReturnValue(new Promise(() => {}));
  page.rerender(<OfflineSession />);
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/shoot/old", expect.anything()));
});
