// sw.js — the service worker. It saves the app's own files in the browser
// so the app opens and works without internet. It never sees your CSV:
// that is read directly by the page and never sent anywhere.

// Change this name whenever you change a file, so browsers fetch the new version.
const CACHE = "abos-v9";

const FILES = [
  "./",
  "index.html",
  "style.css",
  "manifest.webmanifest",
  "js/csv.js",
  "js/banks.js",
  "js/detect.js",
  "js/storage.js",
  "js/calendar.js",
  "js/pdf.js",
  "vendor/pdfjs/pdf.min.mjs",
  "vendor/pdfjs/pdf.worker.min.mjs",
  "js/app.js",
  "icons/icon.svg",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "sample/ubs-sample.csv",
];

// On install: download all files into the cache.
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
  self.skipWaiting();
});

// On activate: delete caches from older versions.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// On every request: answer from the cache first, fall back to the network.
self.addEventListener("fetch", (event) => {
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request))
  );
});
