const CACHE = "tc4-roster-static-v5";
const PRECACHE = [
  "./",
  "./index.html",
  "./app.js?v=5",
  "./app.css?v=5",
  "./manifest.webmanifest",
  "./apple-touch-icon.png",
  "./favicon.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./data.enc.json",
  "./sw.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      try {
        const res = await (url.pathname.endsWith(".enc.json") || url.searchParams.has("v") || url.pathname.endsWith("engine.html") || req.mode === "navigate"
          ? fetch(req.url, { cache: "no-store", credentials: "same-origin" })
          : fetch(req));
        if (res && res.ok) await cache.put(req, res.clone());
        return res;
      } catch {
        const cached = await cache.match(req);
        if (cached) return cached;
        if (req.mode === "navigate") return (await cache.match("./index.html")) || (await cache.match("./")) || Response.error();
        return Response.error();
      }
    }),
  );
});
