const CACHE_NAME = 'student-platform-pwa-v24';
const CACHE_PREFIX = 'student-platform-pwa-';
const CORE_ASSETS = [
  './', './index.html', './manifest.json', './favicon.ico', './icon-192.png', './icon-512.png'
];

self.addEventListener('install', (event) => {
  // Cache core files independently: one optional/missing icon must not prevent
  // the rest of the app shell from being available offline.
  event.waitUntil(caches.open(CACHE_NAME).then(async (cache) => {
    await Promise.all(CORE_ASSETS.map(async (asset) => {
      try {
        const response = await fetch(asset, { cache: 'no-cache' });
        if (response.ok && response.type === 'basic') await cache.put(asset, response);
      } catch (_) {
        // Keep installation resilient when optional assets are absent/offline.
      }
    }));
  }));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map((key) => caches.delete(key))
  )));
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const isSameOrigin = url.origin === self.location.origin;
  const isApi = url.pathname.includes('/api/') || (url.pathname.endsWith('.json') && url.searchParams.has('auth'));
  const hasAuth = request.headers.has('Authorization') || request.headers.has('Cookie');
  const isNavigation = request.mode === 'navigate';

  // Never cache API, cross-origin, authenticated, or private responses.
  if (!isSameOrigin || isApi || hasAuth) return;

  event.respondWith(fetch(request).then((response) => {
    const cacheControl = response.headers.get('Cache-Control') || '';
    if (response.status === 200 && !/no-store|private/i.test(cacheControl)) {
      caches.open(CACHE_NAME).then((cache) => cache.put(request, response.clone())).catch(() => {});
    }
    return response;
  }).catch(() => caches.match(request).then((cached) => {
    if (cached) return cached;
    return isNavigation ? caches.match('./index.html') : Response.error();
  })));
});
