import "fake-indexeddb/auto";
import Dexie from "dexie";
import { deserialize, serialize } from "node:v8";
import { prepareOfflineShell } from "./offlineShell";

// jsdom does not expose structuredClone, which fake-indexeddb uses for stored values.
globalThis.structuredClone ??= (value) => deserialize(serialize(value));

const shellUrl = new URL("/offline", window.location.href).href;
const scriptUrl = new URL("/_next/static/chunks/turbopack-077hmtqrhcoji.js", shellUrl).href;
const updatedScriptUrl = new URL("/_next/static/chunks/1e4xurlwewbv3.js", shellUrl).href;
const latestScriptUrl = new URL("/_next/static/chunks/2sbc6hzb3fpem.js", shellUrl).href;
const styleUrl = new URL("/_next/static/chunks/0e8u3hrevnbar.css", shellUrl).href;
const fontUrl = new URL("/_next/static/media/Oswald_Variable-s.p.36vnzydago666.ttf", shellUrl).href;
const shellHtml = `
  <main id="offline-score-shell"></main>
  <script src="${scriptUrl}"></script>
  <link rel="preload" as="script" href="${scriptUrl}">
  <link rel="stylesheet" href="${styleUrl}">
  <link rel="preload" as="font" href="${fontUrl}">
  <link rel="preload" as="font" href="https://example.com/_next/static/media/36vnzydago666.ttf">
  <link rel="manifest" href="/manifest.webmanifest">
`;
const updatedShellHtml = shellHtml.replaceAll(scriptUrl, updatedScriptUrl);
const options = { cache: "no-store", credentials: "omit", redirect: "error" };
const mockFetch = jest.fn();
const mockRegister = jest.fn();
const worker = { scriptURL: new URL("/sw.js", shellUrl).href };
const database = new Dexie("ArcheryShell");
database.version(1).stores({ assets: "url" });
const entries = database.table<{ url: string; headers: Record<string, string>; body: ArrayBuffer }, string>("assets");
let workers: EventTarget & { controller: typeof worker | null };

function response(url: string, type: string, body = "asset", cacheControl = "public, max-age=31536000, immutable") {
  return {
    url,
    status: 200,
    redirected: false,
    headers: new Headers({
      "content-type": type,
      "cache-control": cacheControl,
      "content-security-policy": "default-src 'self'",
      "content-encoding": "br",
      "content-length": "12",
    }),
    arrayBuffer: async () => new TextEncoder().encode(body).buffer,
  };
}

function serveShell(html = shellHtml, invalidAsset?: ReturnType<typeof response>) {
  mockFetch.mockImplementation(async (url: string) => ({
    [shellUrl]: response(shellUrl, "text/html; charset=utf-8", html),
    [scriptUrl]: response(scriptUrl, "application/javascript"),
    [updatedScriptUrl]: invalidAsset ?? response(updatedScriptUrl, "application/javascript"),
    [latestScriptUrl]: response(latestScriptUrl, "application/javascript"),
    [styleUrl]: response(styleUrl, "text/css"),
    [fontUrl]: response(fontUrl, "font/ttf"),
  })[url]);
}

async function storedHtml() {
  const shell = await entries.get(shellUrl);
  return shell && new TextDecoder().decode(shell.body);
}

const originals = [
  { object: navigator, key: "serviceWorker" },
  { object: window, key: "fetch" },
].map(({ object, key }) => ({ object, key, descriptor: Object.getOwnPropertyDescriptor(object, key) }));

beforeEach(async () => {
  jest.resetAllMocks();
  await entries.clear();
  workers = Object.assign(new EventTarget(), {
    controller: worker as typeof worker | null,
    ready: Promise.resolve({ active: worker }),
    register: mockRegister.mockResolvedValue({ active: worker }),
  });
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: workers });
  Object.defineProperty(window, "fetch", { configurable: true, value: mockFetch });
});

afterEach(() => {
  jest.restoreAllMocks();
  for (const { object, key, descriptor } of originals) {
    if (descriptor) Object.defineProperty(object, key, descriptor);
    else Reflect.deleteProperty(object, key);
  }
});

afterAll(() => database.close());

it("waits for control and stores only HTML and its immutable Next assets", async () => {
  workers.controller = null;
  serveShell();

  const prepared = prepareOfflineShell();
  await Promise.resolve();
  expect(mockFetch).not.toHaveBeenCalled();
  workers.controller = worker;
  workers.dispatchEvent(new Event("controllerchange"));
  await prepared;

  expect(mockRegister).toHaveBeenCalledWith("/sw.js", { updateViaCache: "none" });
  expect(mockFetch.mock.calls).toEqual([
    [shellUrl, options], [scriptUrl, options], [styleUrl, options], [fontUrl, options],
  ]);
  expect(await entries.toCollection().primaryKeys()).toEqual([scriptUrl, styleUrl, fontUrl, shellUrl].sort());
  expect(await storedHtml()).toBe(shellHtml);
  expect((await entries.get(shellUrl))?.headers).toEqual({
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": "default-src 'self'",
  });
});

it("rejects HTML without the generic page marker", async () => {
  serveShell("<main>Sign In</main>");

  await expect(prepareOfflineShell()).rejects.toThrow("missing its marker");
  expect(await entries.count()).toBe(0);
});

it.each([
  response(updatedScriptUrl, "application/javascript", "", "no-cache, must-revalidate"),
  response(updatedScriptUrl, "text/html"),
])("keeps the previous shell when a required asset is unsuitable", async (invalidAsset) => {
  serveShell();
  await prepareOfflineShell();
  serveShell(updatedShellHtml, invalidAsset);

  await expect(prepareOfflineShell()).rejects.toThrow("offline scoring assets");
  expect(await storedHtml()).toBe(shellHtml);
  expect(await entries.get(scriptUrl)).toBeDefined();
  expect(await entries.get(updatedScriptUrl)).toBeUndefined();
});

it("reuses immutable assets and retains one previous asset generation through upgrades", async () => {
  serveShell();
  await prepareOfflineShell();
  mockFetch.mockClear();
  serveShell(updatedShellHtml);

  await prepareOfflineShell();

  expect(mockFetch.mock.calls).toEqual([[shellUrl, options], [updatedScriptUrl, options]]);
  expect(await storedHtml()).toBe(updatedShellHtml);
  expect(await entries.get(scriptUrl)).toBeDefined();

  mockFetch.mockClear();
  await prepareOfflineShell();
  expect(mockFetch.mock.calls).toEqual([[shellUrl, options]]);
  expect(await entries.get(scriptUrl)).toBeDefined();

  mockFetch.mockClear();
  const latestShellHtml = shellHtml.replaceAll(scriptUrl, latestScriptUrl);
  serveShell(latestShellHtml);
  await prepareOfflineShell();
  expect(mockFetch.mock.calls).toEqual([[shellUrl, options], [latestScriptUrl, options]]);
  expect(await storedHtml()).toBe(latestShellHtml);
  expect(await entries.toCollection().primaryKeys()).toEqual([
    latestScriptUrl, updatedScriptUrl, styleUrl, fontUrl, shellUrl,
  ].sort());
});

it("rolls back the upgrade when the required entry cannot be read back", async () => {
  serveShell();
  await prepareOfflineShell();
  serveShell(updatedShellHtml);
  const originalGet = IDBObjectStore.prototype.get;
  jest.spyOn(IDBObjectStore.prototype, "get").mockImplementation(function (this: IDBObjectStore, key) {
    const missingShell = this.transaction.mode === "readwrite" && key === shellUrl;
    return originalGet.call(this, missingShell ? "missing" : key);
  });

  await expect(prepareOfflineShell()).rejects.toThrow("did not retain");
  expect(await storedHtml()).toBe(shellHtml);
  expect(await entries.get(scriptUrl)).toBeDefined();
  expect(await entries.get(updatedScriptUrl)).toBeUndefined();
});
