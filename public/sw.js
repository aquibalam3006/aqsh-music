/*
 * The installed app's service worker. Pages always come from the network (they are personal and
 * change), so nobody ever sees a stale or somebody else's page; without a connection a small
 * offline page appears instead. Only the site's own versioned files are kept.
 */
const CACHE = "aqsh-v3";
const OFFLINE = "/offline.html";
const SHELL = [OFFLINE, "/brand/aqsh-logo-light.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("aqsh-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match(OFFLINE)));
  } else if (url.pathname.startsWith("/_next/static/") || SHELL.includes(url.pathname)) {
    // Kept only if the server calls the file immutable: its name then changes with its content, so a
    // kept copy is never out of date. The development server's files keep their names when they change.
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ??
          fetch(request).then((response) => {
            if (response.ok && /immutable/.test(response.headers.get("Cache-Control") ?? "")) {
              const copy = response.clone();
              event.waitUntil(caches.open(CACHE).then((c) => c.put(request, copy)));
            }
            return response;
          }),
      ),
    );
  }
});
