// Never evict the last encrypted snapshot when a release arrives.
const CACHE = "ourday-v1";
const SHELL = ["./", "index.html", "shim.js", "tasks.js", "school.js", "looks.js", "looks-ui.js", "chat.js", "manifest.webmanifest", "manifest-gil.webmanifest",
  "manifest-libby.webmanifest", "icon.svg", "favicon.ico", "favicon.svg", "icon-192.png", "icon-512.png", "icon-mask-192.png", "icon-mask-512.png", "vendor/qrcode.js"];
self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL.map(path => new Request(new URL(path, self.registration.scope), { cache: "reload" })));
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || !url.href.startsWith(self.registration.scope)) return;
  const key = url.origin + url.pathname;
  const network = fetch(event.request, { cache: "no-store" });
  event.waitUntil(network.then(async response => {
    if (!response.ok) return;
    const copy = response.clone();
    await (await caches.open(CACHE)).put(key, copy);
  }).catch(() => {}));
  event.respondWith(network.then(async response => {
    if (response.status < 500) return response;
    return (await caches.match(key)) || response;
  }, async () => (await caches.match(key)) || Response.error()));
});
