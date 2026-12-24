// sw.js — the service worker. It keeps a copy of the app's own files in the
// browser so the app opens and works without internet. It never sees your
// CSV or PDF: those are read directly by the page and never sent anywhere.
//
// Strategy: "network first". When you're online, every file is fetched fresh
// (so an update shows up on a normal visit) and the copy is refreshed. Only
// when the network fails do we answer from the saved copy.

// Change this name when the list of files changes.
const CACHE = "abos-v11";

const FILES = [
  "./",
  "index.html",
  "style.css",
  "manifest.webmanifest",
  "js/csv.js",
  "js/banks.js",
  "js/detect.js",
  "js/fixed.js",
  "js/storage.js",
  "js/calendar.js",
  "js/pdf.js",
  "js/app.js",
  "fonts/inter-tight-latin.woff2",
  "fonts/inter-tight-latin-ext.woff2",
  "vendor/pdfjs/pdf.min.mjs",
  "vendor/pdfjs/pdf.worker.min.mjs",
  "icons/icon.svg",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "sample/ubs-sample.csv",
];

// On install: download every file into the cache. cache: "reload" skips the
// browser's own short-term cache, so we never save an outdated copy.
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: "reload" }))))
  );
  self.skipWaiting(); // take over right away instead of waiting for all tabs to close
});

// On activate: delete caches from older versions, then control open pages.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const old = (await caches.keys()).filter((k) => k !== CACHE);
      await Promise.all(old.map((k) => caches.delete(k)));
      await self.clients.claim();
      // Versions up to abos-v9 answered from the cache first, so open pages may
      // still show old files. Reload them once so they get the new version.
      if (old.some((k) => /^abos-v[1-9]$/.test(k))) {
        const pages = await self.clients.matchAll({ type: "window" });
        pages.forEach((page) => page.navigate(page.url));
      }
    })()
  );
});

// On every request: try the network first, keep the fresh copy, and fall back
// to the saved copy when offline.
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const sameSite = new URL(request.url).origin === location.origin;

  event.respondWith(
    // "no-cache" means: ask the server whether the file changed (cheap if it didn't).
    fetch(sameSite ? new Request(request, { cache: "no-cache" }) : request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request, { ignoreSearch: true });
        if (cached) return cached;
        // Opening the app offline at any address inside it: show the main page.
        if (request.mode === "navigate") return caches.match("index.html");
        return Response.error();
      })
  );
});
