import Dexie, { type EntityTable } from "dexie";

const SHELL_PATH = "/offline";
const WORKER_PATH = "/sw.js";
const STATIC_PATH = "/_next/static/";
const WORKER_TIMEOUT_MS = 10_000;
const HASHED_ASSET = /[/.-](?:[a-z0-9_-]{13}|[a-f0-9]{16,64})\.(?:js|css|woff2?|ttf|otf)$/i;
const ASSET_CONTENT_TYPE = /^(?:text\/(?:javascript|css)|application\/(?:javascript|octet-stream)|font\/(?:woff2?|ttf|otf))(?:;|$)/i;
const SHELL_ASSETS = 'script[src], link[rel="stylesheet"][href], link[rel="preload"][as="script"][href], link[rel="preload"][as="font"][href]';
const STORED_HEADERS = [
  "content-type", "content-security-policy", "content-security-policy-report-only",
  "cross-origin-embedder-policy", "cross-origin-opener-policy", "cross-origin-resource-policy",
  "permissions-policy", "referrer-policy", "x-content-type-options", "x-frame-options",
];

type ShellEntry = {
  url: string;
  body: ArrayBuffer;
  headers: Record<string, string>;
  assetUrls?: string[];
  previousAssetUrls?: string[];
};

// The service worker reads this database directly through IndexedDB.
const shellDb = new Dexie("ArcheryShell") as Dexie & { assets: EntityTable<ShellEntry, "url"> };
shellDb.version(1).stores({ assets: "url" });

const publicFetch: RequestInit = {
  cache: "no-store",
  credentials: "omit",
  redirect: "error",
};

async function toShellEntry(response: Response): Promise<ShellEntry> {
  const headers: Record<string, string> = {};
  for (const name of STORED_HEADERS) {
    const value = response.headers.get(name);
    if (value !== null) headers[name] = value;
  }
  return { url: response.url, body: await response.arrayBuffer(), headers };
}

function waitForWorker(workers: ServiceWorkerContainer, workerUrl: URL) {
  return new Promise<void>((resolve, reject) => {
    let active = false;

    function cleanup() {
      clearTimeout(timeout);
      workers.removeEventListener("controllerchange", checkController);
    }

    function checkController() {
      if (active && workers.controller?.scriptURL === workerUrl.href) {
        cleanup();
        resolve();
      }
    }

    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error("Offline service worker did not become ready."));
    }, WORKER_TIMEOUT_MS);

    workers.addEventListener("controllerchange", checkController);
    workers.register(workerUrl.pathname, { updateViaCache: "none" })
      .then(() => workers.ready)
      .then(() => {
        active = true;
        checkController();
      })
      .catch((error: unknown) => {
        cleanup();
        reject(error);
      });
  });
}

export async function prepareOfflineShell(): Promise<void> {
  if (!navigator.serviceWorker || !window.indexedDB) {
    throw new Error("This browser does not support offline scoring.");
  }

  const shellUrl = new URL(SHELL_PATH, window.location.origin);
  await waitForWorker(navigator.serviceWorker, new URL(WORKER_PATH, shellUrl));

  const shell = await fetch(shellUrl.href, publicFetch);
  if (shell.status !== 200 || shell.redirected || shell.url !== shellUrl.href ||
      !shell.headers.get("content-type")?.startsWith("text/html")) {
    throw new Error("Could not load the offline scoring page.");
  }

  const shellEntry = await toShellEntry(shell);
  const decoder = new TextDecoder();
  const html = decoder.decode(shellEntry.body);
  const document = new DOMParser().parseFromString(html, "text/html");
  if (!document.getElementById("offline-score-shell")) {
    throw new Error("The offline scoring page is missing its marker.");
  }

  const assets = new Set<string>();
  for (const element of document.querySelectorAll(SHELL_ASSETS)) {
    const href = element.getAttribute("src") ?? element.getAttribute("href");
    if (!href) continue;

    const asset = new URL(href, shellUrl);
    if (asset.origin !== shellUrl.origin || !asset.pathname.startsWith(STATIC_PATH)) continue;
    if (!HASHED_ASSET.test(asset.pathname)) {
      throw new Error("Offline scoring needs a production build.");
    }
    assets.add(asset.href);
  }

  if (!assets.size) throw new Error("The offline scoring page has no static assets.");

  const assetUrls = [...assets];
  const storedAssets = await shellDb.assets.bulkGet(assetUrls);
  const preparedAssets = await Promise.all(assetUrls.map(async (url, index) => {
    const stored = storedAssets[index];
    if (stored) return stored;

    const asset = await fetch(url, publicFetch);
    if (asset.status !== 200 || asset.redirected || asset.url !== url ||
        !ASSET_CONTENT_TYPE.test(asset.headers.get("content-type") ?? "") ||
        !asset.headers.get("cache-control")?.split(",").some((directive) => directive.trim() === "immutable")) {
      throw new Error("Could not load the offline scoring assets.");
    }
    return toShellEntry(asset);
  }));

  await shellDb.transaction("rw", shellDb.assets, async () => {
    const previous = await shellDb.assets.get(shellUrl.href);
    const previousActive = previous?.assetUrls ?? [];
    const sameAssets = previousActive.length === assets.size && previousActive.every((url) => assets.has(url));
    // Keep an earlier document's chunks usable while it finishes loading.
    const previousAssetUrls = sameAssets ? previous?.previousAssetUrls ?? [] : previousActive;
    const entries = [...preparedAssets, { ...shellEntry, assetUrls, previousAssetUrls }];
    const urls = [...assetUrls, shellUrl.href];
    const retained = new Set([...urls, ...previousAssetUrls]);
    const existing = await shellDb.assets.toCollection().primaryKeys();
    await shellDb.assets.bulkDelete(existing.filter((url) => !retained.has(url)));
    await shellDb.assets.bulkPut(entries);
    const saved = await shellDb.assets.bulkGet(urls);
    if (saved.some((entry, index) => !entry || entry.body.byteLength !== entries[index].body.byteLength) ||
        decoder.decode(saved[preparedAssets.length]?.body) !== html) {
      throw new Error("Offline storage did not retain the scoring page and its assets.");
    }
  });
}
