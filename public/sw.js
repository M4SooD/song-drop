const CACHE_NAME = "the-song-drop-v28";
const PRECACHE = [
  "/",
  "/manifest.json",
  "/assets/app.css?v=1",
  "/assets/logo.png?v=5",
  "/assets/logo.svg",
  "/assets/icon-192.png?v=5",
  "/assets/icon-512.png?v=5",
  "/assets/apple-touch-icon.png?v=5",
  "/assets/telegram-web-app.js",
  "/assets/lucide.min.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(PRECACHE.map((url) => cache.add(url)))
    )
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

  // Stale-While-Revalidate for catalog.json, visuals.json, static assets, and root icons
  if (
    url.pathname === "/data/catalog.json" ||
    url.pathname === "/data/visuals.json" ||
    url.pathname.startsWith("/assets/") ||
    url.pathname.endsWith(".png") ||
    url.pathname.endsWith(".svg") ||
    url.pathname.endsWith(".webp")
  ) {
    staleWhileRevalidate(event, req);
    return;
  }

  // Network-first with 2.5s timeout fallback to cache (and "/" fallback for offline navigation)
  event.respondWith(
    caches.match(req).then((cached) => {
      const fetchAndCache = fetch(req).then((res) => {
        if (res && res.ok && (url.pathname === "/" || url.pathname.endsWith(".html") || url.pathname.endsWith(".json"))) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      });

      const offlineFallback = () => cached || (req.mode === "navigate" ? caches.match("/") : undefined);

      if (!cached) {
        return fetchAndCache.catch(offlineFallback);
      }

      return Promise.race([
        fetchAndCache.catch(offlineFallback),
        new Promise((resolve) => setTimeout(() => resolve(cached), 2500))
      ]);
    })
  );
});
