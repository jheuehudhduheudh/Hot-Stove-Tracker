// Hot Stove Tracker — Clean Pass-Through Service Worker (v4.7)
// Keeps the site installable as a desktop/mobile app while purging all old caches
// so the installed app is ALWAYS 100% identical to the live web version.

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
