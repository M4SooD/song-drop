const CACHE_NAME = "the-song-drop-v66";
const MEDIA_CACHE = "the-song-drop-media-v1";
const MAX_MEDIA_ENTRIES = 400;
const PRECACHE = [
  "/",
  "/manifest.json",
  "/assets/app.css?v=3",
  "/assets/fonts/fonts.css",
  "/assets/fonts/pjs-1.woff2",
  "/assets/fonts/pjs-2.woff2",
  "/assets/fonts/pjs-3.woff2",
  "/assets/fonts/pjs-4.woff2",
  "/assets/fonts/vazir-1.woff2",
  "/assets/fonts/vazir-2.woff2",
  "/assets/fonts/vazir-3.woff2",
  "/assets/logo.png?v=5",
  "/assets/logo.svg",
  "/assets/icon-192.png?v=5",
  "/assets/icon-512.png?v=5",
  "/assets/icon-512-maskable.png?v=6",
  "/assets/apple-touch-icon.png?v=5",
  "/assets/telegram-web-app.js",
  "/assets/icons.min.js?v=1"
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
      Promise.all(keys.filter((k) => k !== CACHE_NAME && k !== MEDIA_CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

async function trimMediaCache() {
  try {
    const cache = await caches.open(MEDIA_CACHE);
    const keys = await cache.keys();
    if (keys.length > MAX_MEDIA_ENTRIES) {
      await Promise.all(keys.slice(0, keys.length - MAX_MEDIA_ENTRIES).map((k) => cache.delete(k)));
    }
  } catch (e) {}
}

function cacheFirstMedia(event, req) {
  event.respondWith(
    caches.open(MEDIA_CACHE).then((cache) =>
      cache.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok) {
            cache.put(req, res.clone()).then(() => trimMediaCache()).catch(() => {});
          }
          return res;
        }).catch(() => new Response("", { status: 503 }));
      })
    )
  );
}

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
          .catch(() => cached || new Response("", { status: 503 }));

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

  if (url.origin !== self.location.origin) return;
  if (req.headers.get("range")) return;

  // Offline-capable bounded caching for track covers and synced lyrics
  if (url.pathname === "/api/cover") {
    cacheFirstMedia(event, req);
    return;
  }
  if (url.pathname === "/api/lyrics") {
    staleWhileRevalidate(event, req);
    return;
  }

  // Never intercept other API calls (protects iOS/Safari <audio> streaming & admin mutations)
  if (url.pathname.startsWith("/api/")) return;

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

      const offlineFallback = () => cached || (req.mode === "navigate" ? caches.match("/") : new Response("", { status: 503 }));

      if (!cached) {
        return fetchAndCache.catch(offlineFallback);
      }

      event.waitUntil(fetchAndCache.catch(() => {}));
      return Promise.race([
        fetchAndCache.catch(offlineFallback),
        new Promise((resolve) => setTimeout(() => resolve(cached), 2500))
      ]);
    })
  );
});
