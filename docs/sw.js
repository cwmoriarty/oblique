const CACHE = 'field-deck-v14';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './deck-data.js',
  './ambient.js',
  './app.js',
  './fonts/newsreader-latin.woff2',
  './icon.svg',
  './og-card.png',
  './manifest.webmanifest',
  './tactics/',
  './tactics/index.html',
  './tactics/tactics-data.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const req = event.request;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  /* Network-first for HTML navigations so deploys appear immediately; offline fallback per route */
  if (req.mode === 'navigate') {
    const fallback = /\/tactics(?:\/|$)/.test(url.pathname) ? './tactics/index.html' : './index.html';
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(fallback, copy));
          }
          return res;
        })
        .catch(() => caches.match(fallback))
    );
    return;
  }

  /* Stale-while-revalidate for static assets */
  event.respondWith(
    caches.open(CACHE).then((cache) =>
      cache.match(req).then((cached) => {
        const fresh = fetch(req).then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        }).catch(() => cached);
        return cached || fresh;
      })
    )
  );
});
