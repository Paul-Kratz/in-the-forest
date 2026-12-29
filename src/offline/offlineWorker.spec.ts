/** @jest-environment node */

import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import Dexie from "dexie";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";

const origin = "https://example.com";
const shootId = "507f1f77bcf86cd799439011";
const shellUrl = `${origin}/offline`;
const scriptUrl = `${origin}/_next/static/chunks/2wpawmow_jjj5.js`;
const workerCode = readFileSync("public/sw.js", "utf8");
const transportError = new TypeError("No network");
const handlers = new Map<string, (event: unknown) => void>();
const mockFetch = jest.fn();
const claim = jest.fn();
const skipWaiting = jest.fn();
let indexedDB: IDBFactory;
let open: jest.SpyInstance;
let database: Dexie;

async function seed(url: string, body: string, headers = { "content-type": "text/html" }) {
  await database.table("assets").put({ url, body: new TextEncoder().encode(body).buffer, headers });
  open.mockClear();
}

function navigate(path: string, init?: Record<string, unknown>) {
  const respondWith = jest.fn<void, [Promise<Response>]>();
  handlers.get("fetch")?.({
    request: { url: new URL(path, origin).href, method: "GET", mode: "navigate", headers: new Headers(), ...init },
    respondWith,
  });
  return respondWith.mock.calls[0]?.[0];
}

beforeEach(() => {
  jest.resetAllMocks();
  handlers.clear();
  indexedDB = new IDBFactory();
  open = jest.spyOn(indexedDB, "open");
  database = new Dexie("ArcheryShell", { indexedDB, IDBKeyRange });
  database.version(1).stores({ assets: "url" });
  runInNewContext(workerCode, {
    self: {
      location: { origin },
      addEventListener: (name: string, handle: (event: unknown) => void) => handlers.set(name, handle),
      clients: { claim },
      skipWaiting,
    },
    fetch: mockFetch,
    indexedDB,
    URL,
    Response,
  });
});

afterEach(() => database.close());

it("activates and claims the first page without a reload", () => {
  const waitUntil = jest.fn();
  handlers.get("install")?.({ waitUntil });
  handlers.get("activate")?.({ waitUntil });
  expect(skipWaiting).toHaveBeenCalledTimes(1);
  expect(claim).toHaveBeenCalledTimes(1);
  expect(waitUntil).toHaveBeenCalledTimes(2);
});

it.each([302, 401, 403, 404, 500])("returns online status %i without consulting the shell", async (status) => {
  const online = new Response(null, { status });
  mockFetch.mockResolvedValue(online);

  await expect(navigate(`/shoot/${shootId}/2`)).resolves.toBe(online);
  expect(open).not.toHaveBeenCalled();
});

it.each([
  ["/", shellUrl],
  [`/shoot/${shootId.toUpperCase()}/27`, `${shellUrl}?shootId=${shootId}`],
])("redirects %s to the shell after a transport failure", async (path, expected) => {
  mockFetch.mockRejectedValue(transportError);
  await seed(shellUrl, "Offline");

  const response = await navigate(path);

  expect(response.status).toBe(302);
  expect(response.headers.get("location")).toBe(expected);
  expect(open).toHaveBeenCalledWith("ArcheryShell");
});

it("uses the generic document for every offline selector URL", async () => {
  mockFetch.mockRejectedValue(transportError);
  await seed(shellUrl, "Offline");

  const shell = await navigate(`/offline?shootId=${shootId}`);
  expect(await shell.text()).toBe("Offline");
  expect(shell.headers.get("content-type")).toBe("text/html");
});

it("preserves the transport error and leaves database creation to preparation", async () => {
  mockFetch.mockRejectedValue(transportError);
  await expect(navigate("/")).rejects.toBe(transportError);
  expect(await indexedDB.databases()).toEqual([]);
});

it("serves a prepared script after a transport failure", async () => {
  mockFetch.mockRejectedValue(transportError);
  await seed(scriptUrl, "console.log('offline')", { "content-type": "application/javascript" });

  const script = await navigate(scriptUrl, { mode: "cors", destination: "script" });
  expect(await script.text()).toBe("console.log('offline')");
  expect(script.headers.get("content-type")).toBe("application/javascript");
});

it.each([
  ["/", { method: "POST" }],
  ["/", { mode: "cors", headers: new Headers({ rsc: "1" }) }],
  ["/", { headers: new Headers({ rsc: "1" }) }],
  ["/?_rsc=token", {}],
  ["/offline?_rsc=token", {}],
  ["/api/auth/session", {}],
  ["/login", {}],
  [`/shoot/${shootId}/summary`, {}],
  ["https://elsewhere.test/", {}],
])("leaves ineligible navigation %s alone", (path, init) => {
  expect(navigate(path, init)).toBeUndefined();
  expect(mockFetch).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});
