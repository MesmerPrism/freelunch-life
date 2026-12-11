import { offlineFiles, offlineKey, offlineRevision } from "./offline-assets.mjs";

const scope = new URL(self.registration.scope);
const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(scope.hostname);
const cachePrefix = "freelunch-quest:" + scope.pathname + ":";
const cacheName = cachePrefix + offlineRevision;
const assetUrls = offlineFiles.map((file) => new URL(file, scope).href);
let downloading;

async function isReady(cache) {
  // A partial or cleared cache must never be shown as an offline-ready pack.
  const stored = new Set((await cache.keys()).map(({ url }) => url));
  return assetUrls.every((url) => stored.has(url));
}

async function download() {
  const cache = await caches.open(cacheName);
  await cache.addAll(assetUrls.map((url) => new Request(url, {
    cache: "reload", credentials: "omit", redirect: "error",
  })));
  const retired = (await caches.keys()).filter((name) => name.startsWith(cachePrefix) && name !== cacheName);
  await Promise.all(retired.map((name) => caches.delete(name)));
}

// Local browser previews can have multiple open tabs while files are edited.
if (loopback) self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

// Published updates wait for current app windows to close before activating.
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("message", (event) => {
  const port = event.ports[0];
  const type = event.data?.type;
  if (!port || (type !== "offline-status" && type !== "offline-download")) return;
  event.waitUntil((async () => {
    try {
      if (type === "offline-download") {
        downloading ??= download().finally(() => { downloading = undefined; });
        await downloading;
      }
      const cache = await caches.open(cacheName);
      port.postMessage({ ready: await isReady(cache) });
    } catch {
      port.postMessage({ error: "Offline download failed. Check your connection and try again." });
    } finally {
      port.close();
    }
  })());
});

self.addEventListener("fetch", (event) => {
  const key = offlineKey(event.request, scope);
  if (key) event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    if (!loopback) return await cache.match(key) || fetch(event.request);
    try {
      return await fetch(event.request, { cache: "no-store" });
    } catch (error) {
      const saved = await cache.match(key);
      if (saved) return saved;
      throw error;
    }
  })());
});
