// Both values are filled in by scripts/fill-service-worker.mjs after the build.
const CACHE = "__CACHE_NAME__";
const FILES = "__FILE_LIST__";

// Install: download every app file into a new cache.
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // "reload" skips the browser's normal cache so we get fresh files.
      .then((cache) =>
        cache.addAll(FILES.map((f) => new Request(f, { cache: "reload" }))),
      ),
  );
});

// Activate: delete caches from older versions.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names.filter((n) => n !== CACHE).map((n) => caches.delete(n)),
        ),
      ),
  );
});

// Fetch: answer from the cache first, otherwise use the internet.
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(
    caches
      .match(event.request, { ignoreSearch: true })
      .then((cached) => cached || fetch(event.request)),
  );
});
