// OurDay service worker: always tries the network first, so a new version or new data shows on the
// next open; falls back to the last copy when offline.
const CACHE = "ourday-v1";
const SHELL = ["./", "index.html", "shim.js", "manifest.webmanifest", "manifest-gil.webmanifest", "manifest-libby.webmanifest", "icon.svg", "icon-192.png", "icon-512.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  const key = u.origin + u.pathname;                                   // ignore ?t= cache-busters
  e.respondWith(fetch(e.request, { cache: "no-store" }).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(key, copy)); }
    return r;
  }).catch(async () => (await caches.match(key)) || (await caches.match(u.pathname.endsWith("/") ? "./" : key)) || Response.error()));
});
