/* Trekkr Player PWA — service worker.
   - Halaman (navigasi): network-first → selalu versi terbaru bila online,
     fallback ke cache saat offline.
   - Aset /app (css/js/ikon): stale-while-revalidate → tampil instan dari cache,
     lalu diperbarui di latar belakang untuk pembukaan berikutnya.
   - API & Supabase tidak pernah di-cache.
   Bump CACHE hanya bila daftar SHELL berubah; update kode tidak lagi butuh bump. */
var CACHE = "trekkr-app-v50";
var SHELL = [
  "/app",
  "/app/index.html",
  "/app/app.css",
  "/app/app.js",
  "/app/api.js",
  "/app/manifest.webmanifest",
  "/trekkr-logo.png",
  "/trekkr-auth.js",
  "/app/icons/icon-192.png",
  "/app/icons/icon-512.png",
  "/app/icons/apple-touch-icon.png",
];

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL).catch(function () {}); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) { if (k !== CACHE) return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

function put(req, res) {
  if (!res || !res.ok || res.type === "opaque") return;
  var copy = res.clone();
  caches.open(CACHE).then(function (c) { c.put(req, copy).catch(function () {}); });
}

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);

  // Never cache API or Supabase — always hit the network.
  if (url.pathname.indexOf("/api/") === 0 || url.hostname.indexOf("supabase.co") !== -1) return;
  if (url.origin !== location.origin) return;

  var inApp = url.pathname === "/app" || url.pathname.indexOf("/app/") === 0;
  var shared = url.pathname === "/trekkr-auth.js" || url.pathname === "/trekkr-logo.png";
  if (!inApp && !shared) return;

  // Navigasi: network-first (selalu HTML terbaru), offline → cache.
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req).then(function (res) { put("/app/index.html", res); return res; })
        .catch(function () { return caches.match(req).then(function (hit) { return hit || caches.match("/app/index.html"); }); })
    );
    return;
  }

  // Aset: stale-while-revalidate.
  e.respondWith(
    caches.match(req).then(function (hit) {
      var net = fetch(req).then(function (res) { put(req, res); return res; }).catch(function () { return hit; });
      return hit || net;
    })
  );
});
