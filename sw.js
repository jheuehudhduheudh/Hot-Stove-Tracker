// Hot Stove Tracker — Instant-Sync Service Worker & Notification Click Handler (v5)
const CACHE_NAME = 'hst-shell-v5';
const SHELL_ASSETS = ['/', '/manifest.json', '/logo.svg', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Never intercept live API calls or cross-origin requests
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) {
    return;
  }

  // Always check network fresh for page navigations so GitHub/Vercel updates go live immediately
  const networkReq = req.mode === 'navigate' ? new Request(req, { cache: 'no-cache' }) : req;

  event.respondWith(
    fetch(networkReq)
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((cached) => cached || caches.match('/')))
  );
});

// Focus the installed PWA / tab (or open it) when a user clicks a desktop notification
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification && event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      const isExternal = /^https?:\/\//i.test(targetUrl) && !targetUrl.startsWith(self.location.origin);
      if (isExternal) {
        return self.clients.openWindow(targetUrl);
      }
      for (const client of clientList) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          if (targetUrl && targetUrl !== '/' && 'navigate' in client) {
            return client.navigate(targetUrl).then((navClient) => (navClient ? navClient.focus() : client.focus()));
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
