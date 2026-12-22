import { buildFiles, version } from "virtual:typed-sw-extras";

declare let self: ServiceWorkerGlobalScope;

const SHELL_CACHE = `tc-shell-${version}`;
const RUNTIME_CACHE = "tc-runtime";
const INDEX = "/index.html";

self.addEventListener("install", (event) => {
  self.skipWaiting();
  // Bypass the HTTP cache, so the shell never mixes two deploys.
  const shell = buildFiles.map((url) => new Request(url, { cache: "reload" }));
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.addAll(shell)));
});

self.addEventListener("activate", (event) => {
  const deleteOldCaches = async () => {
    const keys = await caches.keys();
    const stale = keys.filter(
      (key) => key !== SHELL_CACHE && key !== RUNTIME_CACHE,
    );
    await Promise.all(stale.map((key) => caches.delete(key)));
    await self.clients.claim();
  };
  event.waitUntil(deleteOldCaches());
});

const fetchAndCache = async (request: Request) => {
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(RUNTIME_CACHE);
    // A full cache must not fail a response that the network delivered.
    await cache.put(request, response.clone()).catch(() => {});
  }
  return response;
};

const cacheFirst = async (request: Request) =>
  (await caches.match(request)) ?? fetchAndCache(request);

const networkFirst = async (request: Request) => {
  const response = await fetchAndCache(request).catch(() => undefined);
  if (response?.ok) return response;
  return (await caches.match(request)) ?? response ?? Response.error();
};

const pageOrShell = async (request: Request) => {
  try {
    return await fetch(request);
  } catch (error) {
    const shell = await caches.match(INDEX);
    if (shell) return shell;
    throw error;
  }
};

const strategyFor = (request: Request) => {
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") return pageOrShell;
  if (url.pathname.endsWith(".json")) return networkFirst;
  if (request.destination === "image" || buildFiles.includes(url.pathname))
    return cacheFirst;
};

self.addEventListener("fetch", (event) => {
  const strategy = strategyFor(event.request);
  if (strategy) event.respondWith(strategy(event.request));
});
