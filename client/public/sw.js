/*
 * Minimal service worker: only there so the app meets the PWA install criteria.
 * It caches nothing. /api/* (and every other request) always goes straight to the network,
 * so sessions, CSRF tokens and one-time codes are never stored by the worker.
 */
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  // Drop any cache a previous worker version might have left behind, then take control.
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  // Deliberately no respondWith and no caches.*: the browser handles every request normally.
  // The listener exists only for installability.
  void event;
});
