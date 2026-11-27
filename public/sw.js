const CACHE_NAME = "the-song-drop-v14";
const PRECACHE = [
  "/",
  "/manifest.json",
  "/manifest.webmanifest",
  "/assets/logo.png?v=13",
  "/assets/logo.svg?v=13",
  "/assets/icon-192.png?v=13",
  "/assets/telegram-web-app.js",
  "/assets/tailwind.min.js",
  "/assets/lucide.min.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

function staleWhileRevalidate(event, req) {
  event.respondWith(
    caches.open(CACHE_NAME).then((cache) =>
      cache.match(req).then((cached) => {
        const networkPromise = fetch(req)
          .then((res) => {
            if (res && res.ok) {
              cache.put(req, res.clone()).catch(() => {});
            }
            return res;
          })
          .catch(() => cached);

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }
        return networkPromise;
      })
    )
  );
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  // NEVER cache on localhost so local preview is always 100% fresh!
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return;

  // Never intercept API calls or Range audio requests (protects iOS/Safari <audio> streaming)
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (req.headers.get("range")) return;

  // Stale-While-Revalidate for catalog.json, static assets, and root icons (instant 0ms repeat loads + background refresh)
  if (
    url.pathname === "/data/catalog.json" ||
    url.pathname.startsWith("/assets/") ||
    url.pathname.endsWith(".png") ||
    url.pathname.endsWith(".svg")
  ) {
    staleWhileRevalidate(event, req);
    return;
  }

  // Network-first with 2.5s timeout fallback to cache for HTML & manifests
  event.respondWith(
    caches.match(req).then((cached) => {
      const fetchAndCache = fetch(req).then((res) => {
        if (res && res.ok && (url.pathname === "/" || url.pathname.endsWith(".html") || url.pathname.endsWith(".json") || url.pathname.endsWith(".webmanifest"))) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      });

      if (!cached) {
        return fetchAndCache;
      }

      return Promise.race([
        fetchAndCache.catch(() => cached),
        new Promise((resolve) => setTimeout(() => resolve(cached), 2500))
      ]);
    })
  );
});
