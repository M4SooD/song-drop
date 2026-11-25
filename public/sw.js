const CACHE_NAME = "the-song-drop-v12";
const PRECACHE = [
  "/",
  "/manifest.webmanifest",
  "/assets/logo.png?v=12",
  "/assets/logo.svg?v=12",
  "/assets/icon-192.png?v=12",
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

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  // NEVER cache on localhost so local preview is always 100% fresh!
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return;

  // Never intercept API calls or Range audio requests (protects iOS/Safari <audio> streaming)
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (req.headers.get("range")) return;

  // Cache-first for static artwork assets on production
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        });
      })
    );
    return;
  }

  // Network-first for HTML & catalog.json
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && (url.pathname === "/" || url.pathname.endsWith(".html") || url.pathname.endsWith(".json"))) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
