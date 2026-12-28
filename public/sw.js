const SHELL_DB = "ArcheryShell";
const SHELL_PATH = "/offline";
const SCORES_PATH = /^\/shoot\/([a-f0-9]{24})\/\d+\/?$/i;

async function readShellResponse(url) {
  try {
    const entry = await new Promise((resolve) => {
      const open = indexedDB.open(SHELL_DB);
      open.onupgradeneeded = () => open.transaction.abort();
      open.onerror = () => resolve(undefined);
      open.onsuccess = () => {
        const db = open.result;
        try {
          const read = db.transaction("assets").objectStore("assets").get(url);
          read.onsuccess = () => resolve(read.result);
          read.onerror = () => resolve(undefined);
        } catch {
          resolve(undefined);
        } finally {
          db.close();
        }
      };
    });
    if (entry) return new Response(entry.body, { headers: entry.headers });
  } catch {
    return undefined;
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (request.mode === "navigate" && !request.headers.has("RSC") && !url.searchParams.has("_rsc")) {
    const shootId = SCORES_PATH.exec(url.pathname)?.[1];
    if (url.pathname === "/" || url.pathname === SHELL_PATH || shootId) {
      event.respondWith(fetch(request).catch(async (error) => {
        const offlineUrl = new URL(SHELL_PATH, url.origin);
        const shell = await readShellResponse(offlineUrl.href);
        if (!shell) throw error;
        if (url.pathname === SHELL_PATH) return shell;

        if (shootId) offlineUrl.searchParams.set("shootId", shootId.toLowerCase());
        return Response.redirect(offlineUrl.href);
      }));
    }
    return;
  }

  if (url.pathname.startsWith("/_next/static/") && ["script", "style", "font"].includes(request.destination)) {
    event.respondWith(fetch(request).catch(async (error) => {
      const asset = await readShellResponse(url.href);
      if (!asset) throw error;
      return asset;
    }));
  }
});
